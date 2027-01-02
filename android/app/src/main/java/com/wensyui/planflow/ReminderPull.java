package com.wensyui.planflow;

import android.app.job.*;
import android.content.*;
import android.security.keystore.*;
import android.util.Base64;
import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.*;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;

// Only the limited reminder grant survives enrollment. Never persist a Supabase session here.
public class ReminderPull extends JobService {
    static final String ENDPOINT="https://"+BuildConfig.REMINDER_HOST+"/api/push/android";
    static final String KEY="planflow-reminders-v1";
    static final int JOB=52020;
    static SharedPreferences state(Context c){return c.getSharedPreferences(KEY,0);}
    static void clear(Context c){
        state(c).edit().clear().commit();
        c.getSystemService(JobScheduler.class).cancel(JOB);
    }
    private static SecretKey key(boolean create)throws Exception{
        KeyStore store=KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if(store.containsAlias(KEY))return (SecretKey)store.getKey(KEY,null);
        if(!create)throw new IOException();
        KeyGenerator gen=KeyGenerator.getInstance("AES","AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(KEY,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return gen.generateKey();
    }
    private static String seal(String grant)throws Exception{
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE,key(true));
        return Base64.encodeToString(cipher.getIV(),Base64.NO_WRAP)+"."+Base64.encodeToString(
            cipher.doFinal(grant.getBytes(StandardCharsets.UTF_8)),Base64.NO_WRAP);
    }
    private static String open(String sealed)throws Exception{
        String[] parts=sealed.split("[.]");
        Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE,key(false),new GCMParameterSpec(128,Base64.decode(parts[0],Base64.NO_WRAP)));
        return new String(cipher.doFinal(Base64.decode(parts[1],Base64.NO_WRAP)),StandardCharsets.UTF_8);
    }
    static class Denied extends IOException {}
    private static JSONObject request(String auth,JSONObject data)throws Exception{
        HttpsURLConnection conn=(HttpsURLConnection)new URL(ENDPOINT).openConnection();
        try{
            conn.setConnectTimeout(10000);conn.setReadTimeout(15000);
            conn.setInstanceFollowRedirects(false);conn.setUseCaches(false);
            conn.setRequestMethod("POST");conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type","application/json");
            conn.setRequestProperty("Authorization","Bearer "+auth);
            try(OutputStream out=conn.getOutputStream()){out.write(data.toString().getBytes(StandardCharsets.UTF_8));}
            int status=conn.getResponseCode();
            if(status==401)throw new Denied();
            if(status!=200)throw new IOException();
            try(InputStream in=conn.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){
                byte[] buf=new byte[8192];
                for(int n;(n=in.read(buf))!=-1;){
                    if(out.size()+n>4*1024*1024)throw new IOException();
                    out.write(buf,0,n);
                }
                return new JSONObject(out.toString("UTF-8"));
            }
        }finally{conn.disconnect();}
    }
    static void enroll(Context c,String jwt,String owner,String binding,boolean widgets)throws Exception{
        SharedPreferences p=state(c);
        long epoch=p.getLong("epoch",0);
        JSONObject result=request(jwt,new JSONObject().put("mode","enable").put("widgets",widgets));
        if(!owner.equals(result.getString("owner")))throw new Denied();
        if(widgets&&!result.getString("grant").startsWith("display1."))throw new IOException();
        String sealed=seal(result.getString("grant"));
        synchronized(PlanAlarms.class){
            if(!p.getBoolean("safe",false)||binding.isEmpty()||!binding.equals(PlanAlarms.prefs(c).getString("owner",""))||
                !owner.equals(p.getString("user",""))||epoch!=p.getLong("epoch",0))throw new Denied();
            JobInfo job=new JobInfo.Builder(JOB,new ComponentName(c,ReminderPull.class))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPeriodic(15*60000L).setPersisted(true).build();
            if(c.getSystemService(JobScheduler.class).schedule(job)!=JobScheduler.RESULT_SUCCESS)throw new IOException();
            p.edit().putBoolean("widgets",widgets).remove("window").putString("sealed",sealed).putLong("expires",result.getLong("expires"))
                .putString("binding",binding).putString("status","已开启").putLong("epoch",epoch+1).commit();
        }
    }
    // Called under the same lock as the native alarm ledger. A local edit invalidates every in-flight response.
    static boolean local(Context c,String token,String user,long version,boolean safe,String options){
        SharedPreferences p=state(c);
        if(token.isEmpty()||user.isEmpty()||!token.equals(p.getString("binding",token))||!user.equals(p.getString("user",user))){
            if(!p.getAll().isEmpty())clear(c);
            if(token.isEmpty()||user.isEmpty())return true;
        }
        long current=p.getLong("version",0);
        boolean stale=safe&&version<current;
        p.edit().putString("user",user).putLong("version",stale?current:version)
            .putString("options",options).putBoolean("safe",safe).putLong("epoch",p.getLong("epoch",0)+1).commit();
        return !stale;
    }
    static boolean canPull(Context c,SharedPreferences p){
        String owner=p.getString("user","");
        return !owner.isEmpty()&&p.getBoolean("safe",false)&&p.contains("sealed")
            &&p.getString("binding","").equals(PlanAlarms.prefs(c).getString("owner",""))
            &&"[]".equals(TodayWidget.prefs(c).getString("queue:"+owner,"[]"));
    }
    static void pull(Context c){
        SharedPreferences p=state(c);
        long epoch,version;
        String zone=TimeZone.getDefault().getID(),owner,sealed,options;
        synchronized(PlanAlarms.class){
            if(!canPull(c,p)){
                if(p.contains("sealed"))p.edit().putString("status","等待本机同步或打卡处理").apply();
                return;
            }
            epoch=p.getLong("epoch",0);version=p.getLong("version",0);
            owner=p.getString("user","");sealed=p.getString("sealed","");options=p.getString("options","");
        }
        String window=zone+"|"+new java.text.SimpleDateFormat("yyyy-MM-dd",Locale.US).format(new Date())+"|"+options;
        boolean rebuild=!window.equals(p.getString("window",""));
        try{
            if(p.getLong("expires",0)<=System.currentTimeMillis())throw new Denied();
            JSONObject response=request(open(sealed),new JSONObject().put("mode","read").put("zone",zone)
                .put("options",new JSONObject(options)).put("version",rebuild?0:version));
            synchronized(PlanAlarms.class){
                if(version!=p.getLong("version",0)||!canPull(c,p)||epoch!=p.getLong("epoch",0)||!sealed.equals(p.getString("sealed",""))||!owner.equals(response.getString("owner"))
                    ||!zone.equals(TimeZone.getDefault().getID()))return;
                boolean changed=!response.optBoolean("unchanged");
                if(changed){
                    long newer=response.getLong("version");
                    if(newer<version||(!rebuild&&newer==version))return;
                    boolean widgets=p.getBoolean("widgets",false);
                    JSONObject snapshot=widgets?response.getJSONObject("widget"):null;
                    synchronized(TodayWidget.class){
                        SharedPreferences w=TodayWidget.prefs(c);
                        if(!canPull(c,p)||widgets&&!owner.equals(w.getString("owner","")))return;
                        if(widgets){
                            JSONObject old=new JSONObject(w.getString("data","{}"));
                            snapshot.put("theme",old.optString("theme","flow"));
                            if(!w.edit().putString("data",snapshot.toString()).putLong("cloudVersion",newer).commit())throw new IOException();
                            TodayWidget.refresh(c);
                        }
                        PlanAlarms.process(c,response.getJSONArray("rows"),p.getString("binding",""),"跨设备更新",0);
                        p.edit().putLong("version",newer).putString("window",window).putLong("updated",System.currentTimeMillis()).apply();
                    }
                }
                p.edit().putLong("last",System.currentTimeMillis()).putString("status",changed?(p.getBoolean("widgets",false)?"已更新提醒和组件":"已更新提醒"):"云端无变化").apply();
            }
        }catch(Exception e){
            synchronized(PlanAlarms.class){
                if(epoch!=p.getLong("epoch",0)||!sealed.equals(p.getString("sealed","")))return;
                if(e instanceof Denied){
                    p.edit().remove("sealed").putString("status","授权失效，请重新开启").apply();
                    c.getSystemService(JobScheduler.class).cancel(JOB);
                }else p.edit().putString("status","检查失败，保留本机排程").apply();
            }
        }
    }
    @Override public boolean onStartJob(JobParameters params){
        new Thread(()->{try{pull(this);}finally{jobFinished(params,false);}}).start();
        return true;
    }
    @Override public boolean onStopJob(JobParameters params){return false;}
}
