package com.wensyui.planflow;

import android.app.*;
import android.appwidget.*;
import android.content.*;
import android.content.res.Configuration;
import android.graphics.*;
import android.os.*;
import android.util.TypedValue;
import android.view.View;
import android.text.SpannableString;
import android.text.style.*;
import java.util.regex.*;
import android.widget.RemoteViews;
import org.json.*;
import java.util.*;
import static com.wensyui.planflow.TodayWidget.*;

final class WidgetCard {
    private final Context c;
    private final AppWidgetManager manager;
    private final int id,k,height,width,size,fg,accent;
    private final String theme,token,owner,day=local("yyyy-MM-dd"),now=day+"T"+local("HH:mm");
    private final boolean hide;
    private final WidgetMetrics metrics;
    private final JSONObject config, data;
    private final SharedPreferences prefs;
    private final RemoteViews view;
    private static final int FLAGS=PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT;

    WidgetCard(Context context,AppWidgetManager m,int kind,int widgetId)throws JSONException{
        c=context;manager=m;id=widgetId;k=kind;prefs=prefs(c);config=config(c,id);
        String raw=prefs.getString("data","");
        data=raw.isEmpty()?new JSONObject():new JSONObject(raw);
        owner=prefs.getString("owner","");token=prefs.getString("token","");
        boolean landscape=c.getResources().getConfiguration().orientation==Configuration.ORIENTATION_LANDSCAPE;
        Bundle b=m.getAppWidgetOptions(id);
        int h=b.getInt(landscape?AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT:AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT,130);
        int w=b.getInt(landscape?AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH:AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH,250);
        android.util.SizeF selectedSize=null;
        if(Build.VERSION.SDK_INT>=31){
            List<android.util.SizeF> sizes=androidx.core.os.BundleCompat.getParcelableArrayList(
                b,AppWidgetManager.OPTION_APPWIDGET_SIZES,android.util.SizeF.class);
            if(sizes!=null){
                double best=Double.MAX_VALUE;
                for(android.util.SizeF candidate:sizes){
                    if(candidate.getWidth()<=0 || candidate.getHeight()<=0)continue;
                    double delta=Math.hypot(w-candidate.getWidth(),h-candidate.getHeight());
                    if(delta<best){
                        best=delta;
                        selectedSize=candidate;
                    }
                }
            }
        }
        height=Math.max(1,selectedSize==null?h:Math.round(selectedSize.getHeight()));
        width=Math.max(1,selectedSize==null?w:Math.round(selectedSize.getWidth()));
        size=config.optInt("size",15);
        hide=config.optBoolean("private");
        String selected=config.optString("theme","auto");
        theme="auto".equals(selected)?data.optString("theme","flow"):selected;
        switch(theme){
            case "sketch":fg=0xff382c23;accent=0xff324f40;break;
            case "ink":fg=0xff203f37;accent=0xff255347;break;
            case "volt":
                boolean dark=(k==0 || k==4) && config.optBoolean("art",true);
                fg=dark?Color.WHITE:0xff100711;accent=dark?0xffff2496:0xff100813;break;
            case "black":fg=0xffffeffa;accent=0xffff69bd;break;
            case "night":fg=0xfffafafe;accent=0xffb8bdfc;break;
            default:fg=0xff22243a;accent=0xff555acb;
        }
        metrics=new WidgetMetrics(k,width,height,size,c.getResources().getConfiguration().fontScale,
            config.optBoolean("art",true) && punk());
        view=layout(k==4?R.layout.widget_timer_frame:R.layout.today_widget);
    }

    private RemoteViews layout(int resource){return new RemoteViews(c.getPackageName(),resource);}
    private void text(RemoteViews v,int resource,String s,int color,int sp){
        v.setTextViewText(resource,s);
        v.setTextColor(resource,color);
        float scaled=TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP,sp,c.getResources().getDisplayMetrics());
        v.setTextViewTextSize(resource,TypedValue.COMPLEX_UNIT_PX,Math.min(scaled,px(Math.round(sp*metrics.scale))));
    }
    private static void visible(RemoteViews v,int resource,boolean show){
        v.setViewVisibility(resource,show?View.VISIBLE:View.GONE);
    }
    private boolean punk(){return theme.equals("volt") || theme.equals("black");}
    private boolean ink(){return theme.equals("ink");}
    private boolean journal(){return theme.equals("sketch");}
    private void fixed(RemoteViews v,int item,String label,int color,int dp){
        v.setTextViewText(item,label);
        v.setTextColor(item,color);
        v.setTextViewTextSize(item,TypedValue.COMPLEX_UNIT_DIP,dp);
    }
    private boolean compactDay(){return k==2 && width<210 && height>=104 && height<210;}
    private int labelFont(){return ink()||journal()?R.font.lxgwwenkaitc400:R.font.han700;}
    private int digitFont(){return punk()?R.font.black:journal()?R.font.lorai700:ink()?R.font.lora700:R.font.roboto700;}
    private Bitmap labelImage(String text,int sp,int room,int lines){
        return WidgetArt.title(c,text,labelFont(),fg,sp,room,lines,punk());
    }
    private Bitmap amountImage(String value,int sp,int room){
        return WidgetArt.amount(c,value,labelFont(),digitFont(),journal()?0xff80451c:accent,sp,room,punk());
    }
    private void dayRow(JSONObject row,String title,boolean first,int budget,int top)throws JSONException{
        String value=row.getString("label");
        boolean strip=height<104 && width>=210;
        boolean horizontal=strip || !first;
        int left=ink()?Math.min(metrics.pad,10):metrics.pad;
        int room=metrics.inner;
        if(first){
            eventArt=title.matches(".*(生日|生辰).*")?0:title.matches(".*(旅行|出发|旅游).*")?1:title.matches(".*(相识|婚|纪念|恋爱).*")?2:3;
            compactHeart=width<150 || title.length()*(size+1)>room || value.matches(".*[0-9]{3,}.*");
        }
        RemoteViews v=layout(horizontal?R.layout.widget_day_row:R.layout.widget_hero_tall);
        int artSpace=config.optBoolean("art",true) && theme.equals("volt")?
            (strip?Math.min(height*3/4,room/5):horizontal?8:Math.min(room/3,42)):0;
        int countRoom=horizontal?Math.min((room-artSpace)/2,strip?140:108):room-artSpace;
        if(countRoom<116 || value.contains("工作日"))value=value.replace("还有","").trim();
        int lines=!horizontal && budget>=88 && title.length()*(size+1)>room-6?2:1;
        int titleSize=Math.max(14,Math.min(size+2,budget<72?14:18));
        boolean seal=!horizontal && (!compactDay() || room>titleSize*title.length()+64) && ink() && config.optBoolean("art",true) && room>titleSize*title.length()+32;
        int titleRoom=horizontal?room-countRoom-artSpace-4:room-(seal?24:0)-(height<104?artSpace:0);
        if(compactDay() && !config.optBoolean("single")){
            titleRoom=Math.max(36,titleRoom-30);
            if(title.length()*titleSize+5>titleRoom && budget>=98){
                if(title.length()*14+6<=titleRoom)titleSize=14;
                else lines=2;
            }
        }
        Bitmap name=labelImage(title,titleSize,titleRoom,lines);
        v.setImageViewBitmap(R.id.label_ink,name);
        visible(v,R.id.label_ink,true);
        float density=c.getResources().getDisplayMetrics().density;
        int titleHeight=Math.max(seal?26:0,(int)Math.ceil(name.getHeight()/density));
        int sp=horizontal?(strip?Math.min(36,budget/2):21):Math.min(60,Math.max(13,(budget-titleHeight-6)*3/4));
        Bitmap amount=amountImage(value,sp,countRoom);
        v.setImageViewBitmap(R.id.day_ink,amount);
        visible(v,R.id.day_ink,true);
        int x=left,y=top;
        if(horizontal){
            visible(v,R.id.caption,!strip);
            fixed(v,R.id.caption,row.getString("date"),fg,11);
            int pad=Math.max(0,(budget-48)/2);
            v.setViewPadding(R.id.entry,0,px(pad),px(artSpace),px(pad));
            x=width-metrics.pad-artSpace-Math.round(amount.getWidth()/density);
            y+=(budget-Math.round(amount.getHeight()/density))/2;
        }else{
            visible(v,R.id.caption,false);visible(v,R.id.name,false);
            if(seal){
                visible(v,R.id.seal,true);
                v.setImageViewBitmap(R.id.seal,WidgetArt.daySeal());
            }
            int pad=Math.max(0,Math.min(10,(budget-titleHeight-Math.round(amount.getHeight()/density))/2));
            v.setViewPadding(R.id.entry,0,px(pad),0,0);
            y+=pad+titleHeight;
            if(Build.VERSION.SDK_INT>=31){
                v.setViewLayoutHeight(R.id.entry,budget,TypedValue.COMPLEX_UNIT_DIP);
                // The hero centers both labels within the remaining height after padding.
                y+=Math.max(0,(budget-pad-titleHeight-Math.round(amount.getHeight()/density))/2);
            }
        }
        timeAreas.add(new RectF(x-16,y-8,x+amount.getWidth()/density+16,y+amount.getHeight()/density+8));
        v.setContentDescription(R.id.entry,title+" "+row.optString("date")+" "+row.getString("label"));
        v.setOnClickPendingIntent(R.id.entry,open(row.getString("id")));
        add(v);
    }
    private int eventArt,inset;
    private boolean compactHeart;
    private float countColumn;
    private int px(int dp){return Math.round(dp*c.getResources().getDisplayMetrics().density);}
    // Rasterize only short display labels. Long names retain native wrapping.
    private boolean lettering(RemoteViews v,int image,int original,String label,int dp,int maxWidth,int color,boolean glow,boolean outline){
        if(!punk() || maxWidth<24 || label.isEmpty())return false;
        Bitmap b=WidgetArt.lettering(c,label,dp,maxWidth,color,glow,outline);
        if(b==null)return false;
        v.setImageViewBitmap(image,b);
        v.setContentDescription(image,label);
        visible(v,image,true);
        visible(v,original,false);
        return true;
    }
    private int side(){return Math.min(width,height);}
    private boolean dial(){return k==4 && side()>=104;}
    private final List<RectF> timeAreas=new ArrayList<>();
    private Bitmap paper(){
        int design=journal()?1:ink()?2:punk()?3:0;
        int part=new int[]{0,3,1,4,2}[k];
        boolean art=config.optBoolean("art",true);
        int bg=theme.equals("night")?0xff20233a:theme.equals("black")?0xff180c1b:
            journal()?0xfffff1db:ink()?0xfffff6de:punk()?((k==0||k==4)&&art?0xff0d0810:0xffff1689):0xfff4f5ff;
        // Match launcher pixels while leaving room for markers in the RemoteViews bitmap budget.
        android.util.DisplayMetrics dm=c.getResources().getDisplayMetrics();
        float pixelBudget=Math.min(2200000f,dm.widthPixels*(float)dm.heightPixels);
        float scale=Math.min(dm.density,(float)Math.sqrt(pixelBudget/(width*(float)height)));
        int w=Math.max(1,Math.round(width*scale)),h=Math.max(1,Math.round(height*scale));
        if(dial())w=h=Math.min(900,px(side()));
        float radius=config.optInt("radius",18);
        if(Build.VERSION.SDK_INT>=31){
            float system=c.getResources().getDimension(android.R.dimen.system_app_widget_background_radius);
            radius=Math.max(radius,system/c.getResources().getDisplayMetrics().density);
        }
        Bitmap out=WidgetArt.draw(c,design,part,w,h,Math.min(radius,side()/2f)*(dial()?(float)w/side():scale),bg,
            art && (k!=4 || dial()) && !(theme.equals("night") && k!=4) && !(theme.equals("black") && k!=0 && k!=4),eventArt,compactHeart,countColumn);
        if(art && !timeAreas.isEmpty())WidgetArt.softenTimes(out,timeAreas,scale,k==2?bg:0);
        int opacity=config.optInt("opacity",100);
        if(opacity<100)new Canvas(out).drawColor(Color.argb(opacity*255/100,0,0,0),PorterDuff.Mode.DST_IN);
        return out;
    }
    private Bitmap marker(boolean current,boolean done,boolean before,boolean after){
        boolean glow=current && punk();
        int side=glow?144:54;
        Bitmap out=Bitmap.createBitmap(side,side,Bitmap.Config.ARGB_8888);
        Canvas cv=new Canvas(out);cv.translate(side/2f,side/2f);
        if(glow)cv.scale(4f/2.25f,4f/2.25f);
        Paint p=new Paint(Paint.ANTI_ALIAS_FLAG);p.setColor(accent);p.setStrokeWidth(4);
        // Join the two timeline segments inside the transparent marker margin.
        int edge=current?21:ink()?16:journal()?9:12;
        p.setColor(journal()?0xff91734b:ink()?fg:accent);
        p.setStrokeWidth(journal()?3:2.25f);
        if(before)cv.drawLine(0,-27,0,-edge,p);
        if(after)cv.drawLine(0,edge,0,27,p);
        p.setColor(accent);p.setStrokeWidth(4);
        if(!current && ink()){
            cv.rotate(45);p.setStyle(Paint.Style.STROKE);p.setColor(fg);
            cv.drawRect(-11,-11,11,11,p);
        }else if(current && ink()){
            p.setColor(0x44d37339);cv.drawCircle(0,0,26,p);
            p.setColor(0xff9a3021);cv.rotate(45);cv.drawRect(-15,-15,15,15,p);
            p.setStyle(Paint.Style.STROKE);p.setColor(0xffffedc9);cv.drawRect(-10,-10,10,10,p);
        }else if(current && journal()){
            p.setColor(0xffa84421);
            for(int i=0;i<6;i++){
                cv.drawOval(-5,-22+i%3,6,-3,p);cv.rotate(60);
            }
            p.setColor(0xffffd369);cv.drawCircle(0,0,6,p);
        }else if(current && punk()){
            // CSS rings, from the soft outer bloom to the white centre.
            cv.scale(2.25f,2.25f);
            p.setShader(new RadialGradient(0,0,18,new int[]{0xffffbddf,0x68ffbddf,0x44ffbddf,0x00ffbddf},
                new float[]{0,.55f,.67f,1},Shader.TileMode.CLAMP));
            cv.drawCircle(0,0,18,p);p.setShader(null);
            p.setColor(0xffffe2f4);cv.drawCircle(0,0,10,p);
            p.setColor(0xffff3094);cv.drawCircle(0,0,8,p);
            p.setColor(0xff170310);cv.drawCircle(0,0,6,p);
            p.setColor(Color.WHITE);cv.drawCircle(0,0,4,p);
        }else if(current){
            p.setAlpha(punk()?255:60);cv.drawCircle(0,0,22,p);
            p.setColor(Color.WHITE);cv.drawCircle(0,0,15,p);
            if(!punk()){p.setColor(accent);cv.drawCircle(0,0,10,p);}
        }else{
            p.setStyle(Paint.Style.STROKE);
            if(journal()){p.setColor(0xff687541);p.setStrokeWidth(2);cv.drawOval(-8,-9,8,8,p);}
            else {
                if(theme.equals("volt")){
                    p.setStyle(Paint.Style.FILL);p.setColor(Color.WHITE);cv.drawCircle(0,0,11,p);
                    p.setStyle(Paint.Style.STROKE);p.setColor(fg);
                }
                cv.drawCircle(0,0,11,p);
            }
        }
        if(done && !current){
            p.setStyle(Paint.Style.STROKE);p.setStrokeCap(Paint.Cap.ROUND);
            p.setColor(journal()?0xff687541:ink()?fg:accent);p.setStrokeWidth(2.6f);
            cv.drawLines(new float[]{-5,0,-1,4,-1,4,6,-4},p);
        }
        return out;
    }
    private PendingIntent open(String task){
        Intent i=new Intent(c,MainActivity.class).setAction("com.wensyui.planflow.WIDGET")
            .putExtra("token",token).putExtra("page",PAGES[k]).putExtra("task",task);
        return PendingIntent.getActivity(c,Objects.hash(id,task,token),i,FLAGS);
    }
    private PendingIntent broadcast(Intent i,String identity){
        i.setClass(c,TYPES[k]).putExtra("widget",id);
        return PendingIntent.getBroadcast(c,Objects.hash(id,identity,token),i,FLAGS);
    }

    private Bitmap headerIcon(int kind){
        Bitmap icon=Bitmap.createBitmap(72,72,Bitmap.Config.ARGB_8888);
        Canvas cv=new Canvas(icon);cv.scale(3,3);
        Paint p=new Paint(Paint.ANTI_ALIAS_FLAG);
        p.setColor(accent);p.setStyle(Paint.Style.STROKE);p.setStrokeWidth(2);
        p.setStrokeCap(Paint.Cap.ROUND);p.setStrokeJoin(Paint.Join.ROUND);
        if(kind==4){
            p.setStyle(Paint.Style.FILL);
            p.setShader(new LinearGradient(6,2,16,21,new int[]{0xff190819,0xfffdfaff,0xff351f34,0xfffffaff,0xff140914},null,Shader.TileMode.CLAMP));
        }
        String path=kind==4?"M12 0Q14 10 24 12Q14 14 12 24Q10 14 0 12Q10 10 12 0Z":kind==2?"M12 6Q7 2 2 5v14q5-3 10 0 5-3 10 0V5q-5-3-10 1v13":
            kind==3?"M12 2Q-3 21 12 22 27 21 12 2":kind==1?"M4 5h16v16H4zM4 10h16M8 3v4m8-4v4":"M12 2a10 10 0 1 0 .01 0M12 6v6l4 2";
        cv.drawPath(androidx.core.graphics.PathParser.createPathFromPathData(path),p);
        return icon;
    }
    private Bitmap stampFill(int widthDp,boolean checked,boolean repeat,String label){
        int w=px(widthDp),h=px(48);
        Bitmap bitmap=Bitmap.createBitmap(w,h,Bitmap.Config.ARGB_8888);
        Canvas cv=new Canvas(bitmap);
        cv.scale(w/(float)widthDp,h/48f);
        Paint p=new Paint(Paint.ANTI_ALIAS_FLAG);
        float r=ink()?4:15;
        if(journal()){
            cv.scale(widthDp/276f,.5f);
            Path paper=androidx.core.graphics.PathParser.createPathFromPathData(
                "M4 23Q4 14 18 15L260 10Q273 11 272 25L274 68Q272 78 260 77L15 84Q2 84 3 72Z");
            p.setColor(checked?0xff805543:0xff415f40);cv.drawPath(paper,p);
            p.setStyle(Paint.Style.STROKE);p.setStrokeWidth(2);p.setColor(0xffedd6ae);
            cv.scale(.94f,.86f,138,48);cv.drawPath(paper,p);
            return bitmap;
        }
        int[] colors=punk()?new int[]{0xfffffaff,0xff635361,0xffffeefd,0xff726574,0xfffffaff}:
            ink()?new int[]{0xffd5a969,0xfffbe5ae}:new int[]{0xff959afd,0xff494fc2};
        p.setShader(new LinearGradient(0,9,5,39,colors,null,Shader.TileMode.CLAMP));
        cv.drawRoundRect(1,9,widthDp-1,39,r,r,p);
        if(punk() || ink()){
            if(repeat)p.setShader(null);
            p.setColor(0xffff329a);
            if(repeat && punk())cv.drawRoundRect(1,9,widthDp-1,39,r,r,p);
            int top=ink()?0xffbd4935:checked?0xffffb0dc:0xff34142f;
            int bottom=ink()?0xff89271d:checked?0xffff5dad:0xff08040e;
            p.setShader(new LinearGradient(0,10,0,35,top,bottom,Shader.TileMode.CLAMP));
            cv.drawRoundRect(2.5f,10.5f,widthDp-2.5f,37.5f,r-1,r-1,p);
        }
        if(punk()){
            p.setShader(null);p.setTypeface(androidx.core.content.res.ResourcesCompat.getFont(c,R.font.han700));
            p.setTextSize(13);p.setTextSkewX(-.12f);p.setTextAlign(Paint.Align.CENTER);
            p.setColor(checked?0xff210619:0xffff8bc9);
            if(!checked)p.setShadowLayer(3,0,0,0xffff0082);
            cv.drawText(label,widthDp/2f+4,24-(p.ascent()+p.descent())/2,p);
            p.clearShadowLayer();p.setStyle(Paint.Style.STROKE);p.setStrokeWidth(1.6f);
            float x=widthDp/2f-15;
            if(checked){
                cv.drawLine(x-4,24,x-1,27,p);cv.drawLine(x-1,27,x+4,21,p);
            }else{
                cv.drawLine(x-4,24,x+4,24,p);cv.drawLine(x,19,x,29,p);
                if(!repeat){
                    p.setStyle(Paint.Style.FILL);
                    cv.translate(x,24);
                    cv.drawPath(androidx.core.graphics.PathParser.createPathFromPathData("M0 -6Q1 -1 5 0Q1 1 0 6Q-1 1 -5 0Q-1 -1 0 -6Z"),p);
                }
            }
        }
        return bitmap;
    }
    // Leave the corner illustrations free. Short rows retract towards the ends
    // of the page, but measured text always takes priority over the curve.
    private int electricInset(String name,String range,String duration,boolean current,int index,int count){
        Paint pen=new Paint(Paint.ANTI_ALIAS_FLAG);
        pen.setTypeface(Typeface.DEFAULT_BOLD);
        pen.setTextSize((size+(current?4:0))*metrics.scale);
        float nameWidth=pen.measureText(name);
        pen.setTextSize(current?14:12*metrics.scale);
        float timeWidth=pen.measureText(range);
        float durationWidth=Math.max(52,pen.measureText(duration)+10);
        int spare=metrics.inner+metrics.pad-6-40-9-(int)Math.ceil(durationWidth+Math.max(timeWidth,nameWidth));
        float t=count<2?0:2f*index/(count-1)-1;
        return Math.max(0,Math.min(spare,Math.round(width*.13f*t*t+Math.max(0,112-nameWidth)*.32f)));
    }
    private void electricRule(int inset){
        RemoteViews line=layout(R.layout.widget_electric_rule);
        line.setViewPadding(R.id.line_box,px(40),0,px(inset),0);
        add(line);
    }
    private void rule(){
        if(journal()){
            RemoteViews sketch=layout(R.layout.widget_pencil_rule);
            Bitmap stroke=Bitmap.createBitmap(620,12,Bitmap.Config.ARGB_8888);
            Paint pen=new Paint(Paint.ANTI_ALIAS_FLAG);
            pen.setColor(0x996f5029);pen.setStrokeWidth(2);pen.setStyle(Paint.Style.STROKE);
            new Canvas(stroke).drawPath(androidx.core.graphics.PathParser.createPathFromPathData(
                "M2 8Q89 2 184 6T375 5Q488 1 616 6M9 10Q80 5 142 7M458 6Q540 4 610 8"),pen);
            sketch.setImageViewBitmap(R.id.rule,stroke);add(sketch);return;
        }
        RemoteViews line=layout(R.layout.widget_rule);
        line.setInt(R.id.rule,"setBackgroundColor",(fg&0xffffff)|0x31000000);
        add(line);
    }
    private RemoteViews entry(String name,String caption,String right,boolean featured,String task){
        boolean neon=k==1 && featured && punk();
        RemoteViews v=layout(neon?R.layout.widget_charge:k==1 && punk()?R.layout.widget_electric:k==1 && journal()?R.layout.widget_diary:journal()||ink()?R.layout.widget_pen:R.layout.widget_entry);
        text(v,R.id.name,name,featured?accent:fg,featured?size+2:size);
        text(v,R.id.caption,caption,accent,Math.max(11,size-3));
        text(v,R.id.right,right,accent,12);
        visible(v,R.id.caption,!caption.isEmpty());
        visible(v,R.id.right,!right.isEmpty());
        if(k!=0)visible(v,R.id.node,k==1);
        if(k==2 && metrics.inner<160)
            fixed(v,R.id.name,name,fg,Math.min(size,Math.max(11,(metrics.inner-54)/Math.max(1,name.length()))));

        if(k==1){
            int color=featured?(neon?Color.WHITE:journal()?0xffa34425:ink()?0xff9a3021:theme.equals("flow")?0xff4838bb:accent):fg;
            v.setTextColor(R.id.name,color);
            v.setTextColor(R.id.caption,color);
            fixed(v,R.id.right,right,journal()&&!featured?0xff324f40:color,featured?14:12);
            if(featured && width>=300 && metrics.scale<=1.1f){
                if(neon || theme.equals("flow"))fixed(v,R.id.caption,caption,color,14);
                fixed(v,R.id.name,name,color,size+4);
            }
            if(neon){
                // Only the foreground participates in accessibility and click handling.
                boolean large=width>=300 && metrics.scale<=1.1f;
                for(int layer:new int[]{R.id.name_left,R.id.name_right,R.id.name_top,R.id.name_bottom}){
                    if(large)fixed(v,layer,name,0xff340016,size+4);
                    else text(v,layer,name,0xff340016,size+2);
                }
                for(int layer:new int[]{R.id.caption_left,R.id.caption_right,R.id.caption_top,R.id.caption_bottom}){
                    if(large)fixed(v,layer,caption,0xff340016,14);
                    else text(v,layer,caption,0xff340016,Math.max(11,size-3));
                }
                for(int layer:new int[]{R.id.right_left,R.id.right_right,R.id.right_top,R.id.right_bottom})
                    fixed(v,layer,right,0xff340016,14);
            }
            if(journal() && metrics.inner<235 && name.length()*size>metrics.inner-120){
                // Stack the start/end times beside up to two lines of task text.
                fixed(v,R.id.name,name,color,Math.min(14,Math.max(11,(metrics.inner-121)*2/Math.max(1,name.length()))));
            }
            if(journal())fixed(v,R.id.caption,caption.replace("–","\n"),featured?color:0xff66513c,12);
        }
        v.setContentDescription(R.id.entry,name+" "+caption+" "+right);
        v.setOnClickPendingIntent(R.id.entry,open(task));
        return v;
    }
    private Bitmap progress(int percent){
        int w=Math.max(140,Math.min(840,metrics.inner*2));
        Bitmap track=Bitmap.createBitmap(w,28,Bitmap.Config.ARGB_8888);
        Canvas canvas=new Canvas(track);
        Paint p=new Paint(Paint.ANTI_ALIAS_FLAG);
        boolean neon=punk() && config.optBoolean("art",true);
        Path capsule=new Path();
        int radius=neon?13:journal()?7:9;
        capsule.addRoundRect(new RectF(1,14-radius,w-1,14+radius),radius,radius,Path.Direction.CW);
        p.setColor(neon?Color.BLACK:journal()?0xffe5d6b8:ink()?0xffd9e6da:theme.equals("flow")?0xffe6e7ff:(fg&0xffffff)|0x26000000);
        canvas.drawPath(capsule,p);
        int edge=Math.round(w*Math.max(0,Math.min(percent,100))/100f);
        canvas.save();
        canvas.clipPath(capsule);
        p.setColor(journal()?0xff54643b:accent);
        if(neon){
            Path fill=new Path();
            fill.addRoundRect(new RectF(0,1,edge,27),13,13,Path.Direction.CW);
            canvas.clipPath(fill);
            p.setColor(0xffff1494);
            canvas.skew(-.268f,0);
            for(int x=0;x<w+8;x+=26)canvas.drawRect(x,0,x+22,28,p);
        }else{
            if(theme.equals("flow"))p.setShader(new LinearGradient(0,0,Math.max(1,edge),0,0xff525dd2,0xff9385f2,Shader.TileMode.CLAMP));
            if(journal()){
                Path pencil=new Path();
                pencil.moveTo(0,16);pencil.cubicTo(edge*.35f,17,edge*.75f,12,edge,13);
                p.setStyle(Paint.Style.STROKE);p.setStrokeCap(Paint.Cap.ROUND);p.setStrokeWidth(12);
                canvas.clipRect(0,0,edge,28);
                canvas.drawPath(pencil,p);
            }else canvas.drawRoundRect(0,14-radius,edge,14+radius,radius,radius,p);
        }
        canvas.restore();
        if(neon){
            p.setColor(0xffffa6d4);p.setStyle(Paint.Style.STROKE);p.setStrokeWidth(1.7f);
            canvas.drawPath(capsule,p);
        }
        return track;
    }
    private void add(RemoteViews v){view.addView(R.id.content,v);}
    private void empty(String s){add(entry(s,"","",false,null));}

    void show()throws JSONException{
        int vertical=metrics.vertical;
        // Keep the entire 36dp halo inside the row, including its leading edge.
        int left=k==1 && punk()?6:k==2 && ink()?Math.min(10,metrics.pad):metrics.pad;
        view.setViewPadding(R.id.inset,px(left),px(vertical),px(metrics.pad+metrics.gutter),px(vertical));
        view.setOnClickPendingIntent(R.id.widget_card,open(null));
        view.removeAllViews(R.id.content);
        visible(view,R.id.heading,height>=104 && k!=4 && !compactDay());
        String name=theme.equals("ink") ? new String[]{"当下要事","今日行程","佳期","践行","静心"}[k] : NAMES[k];
        int offset=(ink() || journal()) && k<=1 && config.optBoolean("art",true)?Math.min(20,Math.max(0,metrics.inner-94)):0;
        boolean icon=(k<=1 && width>=230 && !(journal() || ink())) || (k==3 && punk() && width>=210);
        if(k!=4){
            boolean showSeal=ink() && offset>=20;
            visible(view,R.id.title_seal,showSeal);
            if(showSeal){
                view.setImageViewBitmap(R.id.title_seal,WidgetArt.daySeal());
                offset=0;
            }
            visible(view,R.id.heading_icon,icon);
            if(icon)view.setImageViewBitmap(R.id.heading_icon,headerIcon(k==3?4:k));
        }
        int cornerRoom=k==0 && width<225 && config.optBoolean("art",true) && (journal() || punk())?
            Math.min(Math.max(0,metrics.inner-offset-96),width/4):0;
        boolean wideTitle=width>=300 && k<=1;
        int titleSize=wideTitle?(punk()?22:journal()||ink()?21:18):metrics.headerFont(name,offset+cornerRoom);
        if(k==2)titleSize=Math.min(11,titleSize);
        int headingId=wideTitle && (journal()||ink())?R.id.paper_title:
            punk() && width>=245 && k<=1?R.id.neon_title:R.id.widget_name;
        if(k!=4){
            visible(view,R.id.widget_name,headingId==R.id.widget_name);
            visible(view,R.id.paper_title,headingId==R.id.paper_title);
            visible(view,R.id.neon_title,headingId==R.id.neon_title);
            fixed(view,headingId,name,ink()?fg:theme.equals("flow")?0xff393f81:accent,titleSize);
            view.setViewPadding(headingId,px(wideTitle && offset>0?29:offset),0,0,0);
        }
        inset=config.optBoolean("art",true) && k<=1 && width>=225?
            Math.min(Math.max(0,metrics.inner-160),punk()?(k==1?width/5:width/6):k==0?(journal()?width/4:width/10):0):0;
        inset+=cornerRoom;
        if(k==1 && punk() && width>=245)
            inset=Math.min(inset,Math.max(0,metrics.inner-23-48-titleSize*name.length()-6));
        if(k==0 && (theme.equals("flow") || ink()))inset=0;
        if(k==0 && punk() && width>=225)inset=Math.min(width/3,Math.max(0,metrics.inner-180));
        if(k==0 && punk() && width<225)inset=Math.min(inset,Math.max(0,metrics.inner-48-titleSize*name.length()-2));
        int headingLeft=px(metrics.pad-left);
        int top=k==1 && ink()?1:4;
        int bottom=k==1 && punk()?0:8-top;
        view.setViewPadding(R.id.heading,headingLeft,px(top),px(inset),px(bottom));
        if(k!=4)visible(view,R.id.ink_title,false);
        // fitStart also scales small header bitmaps up to 28dp. Bound the drawable area.
        if(k==2)view.setViewPadding(R.id.ink_title,0,px(8),0,px(8));
        if(k!=4)
            lettering(view,R.id.ink_title,headingId,name,titleSize,metrics.inner-inset-(icon?74:48),accent,false,false);
        visible(view,R.id.page_button,false);
        if(k!=4)visible(view,R.id.compact_page,false);
        JSONObject daily=today(data);
        if(k==0)currentFocus(owner.isEmpty()?null:daily);
        else if(daily==null || owner.isEmpty())empty("打开应用刷新");
        else if(k==4)timer();
        else list(daily);
        view.setImageViewBitmap(R.id.paper,paper());
        manager.updateAppWidget(id,view);
    }

    private void focusText(RemoteViews card,int field,int h,String left,String right,int color,int sp,boolean center){
        boolean title=field==R.id.focus_ink;
        Bitmap text=WidgetArt.focusLine(c,metrics.inner,h,left,right,labelFont(),color,sp,center,
            title && punk() && config.optBoolean("art",true),title && journal(),title);
        if(field==R.id.status && !center && ink() && config.optBoolean("art",true)){
            int edge=px(Math.min(h-2,18));
            new Canvas(text).drawBitmap(WidgetArt.daySeal(),null,new Rect(0,(text.getHeight()-edge)/2,edge,(text.getHeight()+edge)/2),new Paint(Paint.FILTER_BITMAP_FLAG));
        }
        card.setImageViewBitmap(field,text);
        visible(card,field,true);
    }

    private void currentFocus(JSONObject snapshot)throws JSONException{
        visible(view,R.id.heading,false);
        RemoteViews card=layout(R.layout.widget_current);
        JSONArray slots=snapshot==null?null:snapshot.optJSONArray("slots");
        JSONObject selected=null,next=null;
        for(int i=0;slots!=null && i<slots.length();i++){
            JSONObject slot=slots.getJSONObject(i);
            if(slot.optBoolean("done") || slot.getString("end").compareTo(now)<=0)continue;
            if(selected==null)selected=slot;
            else if(slot.getString("start").compareTo(now)>0){next=slot;break;}
        }
        int space=height-2*metrics.vertical;
        if(selected==null){
            JSONArray all=snapshot==null?null:snapshot.optJSONArray("timeline");
            boolean finished=all!=null && all.length()>0;
            for(int i=0;finished && i<all.length();i++)finished=all.getJSONObject(i).optBoolean("done");
            String message=snapshot==null?"打开应用刷新":finished?"今日计划已完成":
                all==null || all.length()==0?"今日暂无安排":"今日安排已结束";
            focusText(card,R.id.focus_ink,40,message,"",fg,size+1,true);
            card.setContentDescription(R.id.entry,message);
            card.setOnClickPendingIntent(R.id.entry,open(null));
            add(card);return;
        }
        String start=selected.getString("start"),end=selected.getString("end");
        String title=hide?"••••":selected.getString("title");
        String range=selected.optString("range",start.substring(11,16)+"–"+end.substring(11,16));
        java.text.SimpleDateFormat fmt=new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm",Locale.US);
        long a,b;
        try{a=fmt.parse(start).getTime();b=fmt.parse(end).getTime();}
        catch(java.text.ParseException bad){empty("打开应用刷新");return;}
        long time=System.currentTimeMillis();
        boolean active=a<=time,compact=width<205;
        int percent=(int)Math.max(0,Math.min(100,(time-a)*100/Math.max(1,b-a)));
        long mins=Math.max(1,((active?b:a)-time+59999)/60000);
        String state=active?"进行中":"下一项";
        String detail=active?"剩余 "+mins+" 分钟":mins+" 分钟后开始";
        boolean preview=active && next!=null && width>=285 && space>=112;
        int info=space>=118?23:17;
        int header=space>=118?24:18;
        int bar=active?12:0;
        int footer=preview?22:0;
        int headline=Math.max(18,Math.min(58,space-header-info*2-bar-footer-2));
        String heading=ink()?"当下要事":"当前重点";
        int accentText=punk() && config.optBoolean("art",true)?0xffff80c4:accent;
        String offset=(ink() || journal()) && config.optBoolean("art",true)?"　　":"";
        focusText(card,R.id.status,header,compact?state:offset+heading+"  ·  "+state,"",accentText,13,compact);
        focusText(card,R.id.focus_ink,headline,title,"",fg,size+(compact?3:6),compact);
        focusText(card,R.id.caption,info,range,"",fg,compact?13:14,compact);
        if(active){
            card.setImageViewBitmap(R.id.bar,progress(percent));
            visible(card,R.id.bar,true);
        }
        focusText(card,R.id.remaining,info,compact && active?percent+"% · "+detail:detail,
            active && !compact?percent+"%":"",accentText,compact?12:13,compact);
        String description=state+" "+title+" "+range+" "+detail+(active?" "+percent+"%":"");
        if(preview){
            String following="下一项  "+(hide?"••••":next.getString("title"));
            String at=next.getString("start").substring(11,16);
            focusText(card,R.id.next_title,footer,following,at,fg,12,false);
            description+=" "+following+" "+at;
        }
        PendingIntent target=open(selected.optString("task",null));
        view.setOnClickPendingIntent(R.id.widget_card,target);
        card.setOnClickPendingIntent(R.id.entry,target);
        card.setContentDescription(R.id.entry,description);
        add(card);
    }

    private void list(JSONObject d)throws JSONException{
        JSONArray source=d.getJSONArray(new String[]{"slots","timeline","days","habits"}[k]);
        List<JSONObject> rows=new ArrayList<>();
        String pin=config.optString("pin","");
        boolean found=false;
        for(int n=0;n<source.length();n++){
            JSONObject row=source.getJSONObject(n);

            if(!pin.isEmpty() && pin.equals(row.optString("id"))){rows.add(0,row);found=true;}
            else rows.add(row);
        }
        if(!pin.isEmpty() && !found){empty("固定项不可用");return;}
        if(k==2 && pin.isEmpty())rows.sort(Comparator.comparing(a->!a.optBoolean("home")));
        if(rows.isEmpty()){empty(new String[]{"暂无后续安排","今天暂无安排","暂无重要日","今天暂无打卡"}[k]);return;}
        boolean solo=k>=2 && (config.optBoolean("single") || rows.size()==1);
        if(solo)visible(view,R.id.heading,false);
        boolean stripPage=k==3 && height<104 && width>=218 && !solo && rows.size()>1;
        boolean arrowOverlay=compactDay() || (k==3 && (stripPage || width<210 || (width<280 && height<205)));
        if(arrowOverlay)visible(view,R.id.heading,false);
        boolean heading=!solo && !arrowOverlay && height>=104;
        int foot=k==1 && theme.equals("volt") && config.optBoolean("art",true)?
            Math.min(height-104,Math.round(.19f*Math.min(width,height*.8f))):0;
        int available=metrics.available(heading,false)-Math.max(0,foot);
        int capacity=arrowOverlay?1:metrics.capacity(k,available,solo);
        if(heading && rows.size()>capacity){
            available=metrics.available(true,true)-Math.max(0,foot);
            capacity=metrics.capacity(k,available,solo);
        }

        if(k==3 && !solo && !arrowOverlay){
            int rowHeight=width>=280 && height<205?48:54;
            capacity=Math.max(1,(available+1)/(rowHeight+1));
        }
        if(k==2 && heading && rows.size()<=capacity)available-=6;
        boolean single=k>=2 && config.optBoolean("single");
        int initial=0;
        if(k==1){
            if(journal() && heading && available-capacity*metrics.row>=5){rule();available-=5;}
            for(int i=0;i<rows.size();i++){
                JSONObject slot=rows.get(i);
                if(!slot.optBoolean("done") && slot.getString("end").compareTo(now)>0){initial=i/capacity;break;}
            }
        }
        int page=single || (height<104 && !stripPage) ? 0 : prefs.getInt("page:"+id,initial);
        if(page*capacity>=rows.size())page=0;
        int pages=(rows.size()+capacity-1)/capacity;
        if(k==2 && heading && pages==1 && Build.VERSION.SDK_INT>=31)
            view.setViewLayoutHeight(R.id.heading,36,TypedValue.COMPLEX_UNIT_DIP);
        if(!single && pages>1 && (height>=104 || stripPage)){
            int arrow=arrowOverlay?R.id.compact_page:R.id.page_button;
            visible(view,arrow,true);
            if(!arrowOverlay)
                view.setViewPadding(R.id.heading,px(k==1 && punk()?metrics.pad-6:k==2 && ink()?Math.max(0,metrics.pad-10):0),0,px(inset),0);
            String unit=capacity==1 && k>=2?"项":"页";
            fixed(view,arrow,"›",accent,22);
            view.setContentDescription(arrow,"第"+(page+1)+unit+"，共"+pages+unit+"，点击切换");
            view.setOnClickPendingIntent(arrow,broadcast(new Intent("planflow.page").putExtra("page",(page+1)%pages),"page"));
        }
        int nextIndex=-1;
        if(k==1){
            for(int index=0;index<rows.size();index++){
                JSONObject slot=rows.get(index);
                if(!slot.optBoolean("done") && slot.getString("start").compareTo(now)>0){
                    nextIndex=index;break;
                }
            }
        }
        int previousInset=0;
        float rowTop=metrics.vertical+(heading?(pages>1?48:36):0);
        for(int n=page*capacity;n<Math.min(rows.size(),(page+1)*capacity);n++){
            JSONObject row=rows.get(n);
            String name=hide?"••••":row.getString("title");
            String task=row.optString("task",null);
            if(k==3){
                int shown=Math.min(capacity,rows.size()-page*capacity);
                int index=n-page*capacity;
                habit(row,name,capacity==1,available,index,shown,stripPage);
                continue;
            }
            if(k==2){
                int index=n-page*capacity;
                int head=capacity==1?available:76;
                int top=metrics.vertical+(heading?(pages>1?48:36):0);
                dayRow(row,name,index==0,index==0?head:metrics.row,top+(index==0?0:head+(index-1)*metrics.row));
                continue;
            }
            boolean done=row.optBoolean("done");
            String start=row.getString("start"), end=row.getString("end");
            boolean current=!done && start.compareTo(now)<=0 && now.compareTo(end)<0;
            String range=row.optString("range",(start.startsWith(day)?"":"昨日 ")+start.substring(11,16)+"–"
                +(end.startsWith(day)?"":end.substring(5,10)+" ")+end.substring(11,16));
            int shown=Math.min(capacity,rows.size()-page*capacity);
            RemoteViews v=entry(name,range,row.optInt("minutes")+"分钟",current,task);
            if(k==1){
                v.setContentDescription(R.id.entry,(done?"已完成":current?"进行中":"未开始")+" "+range+" "+name+" "+row.optInt("minutes")+"分钟");
                if(n==nextIndex && range.length()<=11 && metrics.inner>=228 && metrics.scale<=1.1f && !journal()){
                    fixed(v,R.id.caption,range+"  下一项",fg,12);
                    v.setContentDescription(R.id.entry,"下一项 "+range+" "+name+" "+row.optInt("minutes")+"分钟");
                }
                if(!journal() && metrics.inner>=224){
                    visible(v,R.id.duration_rule,true);
                    v.setInt(R.id.duration_rule,"setBackgroundColor",(fg&0xffffff)|0x4a000000);
                }
                if(journal() && n==nextIndex && metrics.inner>=260 && name.length()*size<=metrics.inner-145){
                    visible(v,R.id.upcoming,true);
                    fixed(v,R.id.upcoming,"下一项",journal()?0xffa34425:punk()?0xffff73bc:accent,10);
                    v.setContentDescription(R.id.entry,"下一项 "+range+" "+name+" "+row.optInt("minutes")+"分钟");
                }
                boolean separator=!journal() && n>page*capacity;
                if(theme.equals("volt")){
                    int endInset=electricInset(name,range+(n==nextIndex?"  下一项":""),row.optInt("minutes")+"分钟",current,n-page*capacity,shown);
                    v.setViewPadding(R.id.entry,0,0,px(endInset),0);
                    if(current)lettering(v,R.id.active_ink,R.id.active_native,name,size+4,metrics.inner-endInset-110,Color.WHITE,false,true);
                    else lettering(v,R.id.label_ink,R.id.name,name,size+(available/shown>=52?2:0),metrics.inner-endInset-103,fg,false,false);
                    if(separator)electricRule((previousInset+endInset)/2);
                    previousInset=endInset;
                }else if(separator)rule();
                int gap=Math.min(journal()?22:16,Math.max(1,(available/Math.max(1,shown)-metrics.row)/2+(journal()?12:4)));
                if(shown>=4 && metrics.scale<=1.1f && size<=15){
                    if(theme.equals("volt")){
                        gap=Math.max(1,gap-(height>=460?0:2));
                        if(height>=460 && width>=300 && !current && available/shown>=51){
                            fixed(v,R.id.name,name,fg,size+1);
                            fixed(v,R.id.caption,range+(n==nextIndex && range.length()<=11?"  下一项":""),fg,13);
                        }
                    }
                    else if(available/shown>=55)gap+=journal()?1:2;
                }
                if(journal() && n==nextIndex)gap=Math.max(1,gap-6);
                // Share spare height between nodes, including on a partially filled page.
                int item=n-page*capacity;
                int free=available-(heading && pages==1?6:0)-(journal()?0:shown-1);
                int slot=free*(item+1)/shown-free*item/shown;
                boolean stretch=shown>1 && slot>=metrics.row;
                if(stretch && Build.VERSION.SDK_INT>=31){
                    v.setViewLayoutHeight(R.id.entry,slot,android.util.TypedValue.COMPLEX_UNIT_DIP);
                    gap=0;
                }else if(stretch)gap=Math.max(0,(slot-metrics.row)/2);
                if(theme.equals("volt")){
                    float rowHeight=stretch?slot:Math.max(48,(current?48:36)+gap*2);
                    float center=rowTop+rowHeight/2-10;
                    timeAreas.add(new RectF(40,center-14,Math.min(width-12,46+range.length()*8),center+14));
                    rowTop+=rowHeight+1;
                }
                int bottomGap=journal() && n+1==page*capacity+shown?0:gap;
                v.setViewPadding(R.id.row_text,0,px(gap),0,px(bottomGap));

                v.setImageViewBitmap(R.id.dot,marker(current,done,n>page*capacity,n+1<page*capacity+shown));
                v.setContentDescription(R.id.dot,done?"已完成":current?"进行中":"未开始");
                if(journal()){
                    Bitmap line=Bitmap.createBitmap(20,128,Bitmap.Config.ARGB_8888);
                    Paint pen=new Paint(Paint.ANTI_ALIAS_FLAG);pen.setStyle(Paint.Style.STROKE);
                    pen.setColor(0xff91734b);pen.setStrokeWidth(3);
                    Path curve=new Path();curve.moveTo(10,0);curve.cubicTo(18,32,2,88,10,128);
                    new Canvas(line).drawPath(curve,pen);
                    v.setImageViewBitmap(R.id.stem,line);
                    v.setImageViewBitmap(R.id.lead,line);
                }else{
                    for(int segment:new int[]{R.id.lead,R.id.stem})
                        v.setInt(segment,"setBackgroundColor",ink()?fg:accent);
                }
                // Keep both half-lines measured so every marker stays vertically centered.
                v.setViewVisibility(R.id.lead,n==page*capacity?View.INVISIBLE:View.VISIBLE);
                v.setViewVisibility(R.id.stem,n+1>=Math.min(rows.size(),(page+1)*capacity)?View.INVISIBLE:View.VISIBLE);
            }
            add(v);
        }
    }

    private void habit(JSONObject h,String title,boolean large,int space,int index,int shown,boolean stripPage)throws JSONException{
        project(h,new JSONArray(prefs.getString("queue:"+owner,"[]")),day);
        JSONArray records=h.getJSONArray("records");
        int count=records.length();
        boolean multi=h.optBoolean("multiple");
        String label=count==0?"打卡":multi?"＋再打卡":"✓ 已打卡";
        String countText=count+" 次"+(h.optBoolean("pending")?" · 待同步":" · 今日打卡");
        Intent action=new Intent("planflow.stamp").putExtra("token",token).putExtra("date",day)
            .putExtra("habit",h.getString("id")).putExtra("multiple",multi)
            .putExtra("expected",records.optString(0,""));
        PendingIntent stamp=broadcast(action,h.getString("id")+day+records.optString(0,"")+multi);

        if(width<210 && height<104){
            RemoteViews small=layout(R.layout.widget_stamp_strip);
            int room=metrics.inner-52;
            String total=count+" 次"+(h.optBoolean("pending")?" 待同步":"");
            small.setImageViewBitmap(R.id.label_ink,labelImage(title,14,room,1));
            small.setImageViewBitmap(R.id.count_ink,amountImage(total,Math.min(30,Math.max(16,(space-23)*3/4)),room));
            small.setImageViewBitmap(R.id.action_fill,stampFill(52,count>0&&!multi,count>0&&multi,count==0?"打卡":multi?"再打":"已打"));
            fixed(small,R.id.right,punk()?"":count==0?"打卡":multi?"再打":"已打",Color.WHITE,12);
            small.setContentDescription(R.id.entry,title+" "+total);
            small.setContentDescription(R.id.right,title+"，"+countText+"，"+(count>0&&!multi?"取消打卡":label));
            small.setOnClickPendingIntent(R.id.entry,open(null));
            small.setOnClickPendingIntent(R.id.right,stamp);
            add(small);return;
        }
        boolean stack=large && (space>=104 || width<210);
        RemoteViews v=layout(stack?R.layout.widget_stamp:R.layout.widget_stamp_row);
        boolean checked=count>0 && !multi,repeat=count>0 && multi;
        String word=checked?"已打":repeat?"再打":"打卡";
        int button=stack?Math.min(metrics.inner,86):70;
        boolean pending=h.optBoolean("pending");
        int arrowSpace=stripPage?48-metrics.pad:0;
        int stripGain=0;
        if(stripPage && width<280 && Build.VERSION.SDK_INT>=31){
            button=56;
            stripGain=28;
            v.setViewLayoutWidth(R.id.stamp_area,button,TypedValue.COMPLEX_UNIT_DIP);
            v.setViewLayoutWidth(R.id.caption_holder,38,TypedValue.COMPLEX_UNIT_DIP);
        }
        if(!large)countColumn=(width-metrics.pad-96f)/width;
        int titleRoom=stack?metrics.inner-(config.optBoolean("single")?0:36):metrics.inner-122-arrowSpace+stripGain;
        boolean icon=titleRoom>=title.length()*size+30 && !hide && (title.contains("阅读")||title.contains("喝水"));
        visible(v,R.id.habit_icon,icon);
        if(icon){
            v.setImageViewBitmap(R.id.habit_icon,headerIcon(title.contains("阅读")?2:3));
            titleRoom-=20;
        }
        int titleSp=Math.max(11,Math.min(stack?18:16,Math.min(size+1,titleRoom/Math.max(1,title.length()))));
        fixed(v,R.id.name,title,fg,titleSp);
        if(titleRoom>=title.length()*titleSp)
            lettering(v,R.id.label_ink,R.id.name,title,titleSp,titleRoom,fg,false,false);
        int countRoom=stack?metrics.inner/2:stripGain>0?37:50;
        int digit=stack?Math.min(62,Math.max(16,(space-72)*2/3)):large?29:21;
        digit=Math.max(12,Math.min(digit,(countRoom-14)*4/(3*String.valueOf(count).length())));
        String total=count+" 次";
        SpannableString tally=new SpannableString(total+(pending?"\n待同步":""));
        tally.setSpan(new AbsoluteSizeSpan(digit,true),0,String.valueOf(count).length(),33);
        tally.setSpan(new StyleSpan(Typeface.BOLD),0,String.valueOf(count).length(),33);
        fixed(v,R.id.caption,tally.toString(),fg,11);
        v.setTextViewText(R.id.caption,tally);
        if(!pending)lettering(v,R.id.count_ink,R.id.caption,total,digit,countRoom,fg,false,false);
        if(stack){
            int end=Math.max(config.optBoolean("single")?0:32,metrics.inner-Math.max(countRoom,title.length()*titleSp+(icon?20:0)+6));
            v.setViewPadding(R.id.habit_title,0,0,px(end),0);
            v.setViewPadding(R.id.caption_holder,0,0,px(metrics.inner-countRoom),0);
            v.setViewPadding(R.id.stamp_area,px(metrics.inner-button),0,0,0);
            if(space<100){
                visible(v,R.id.caption_holder,false);
                visible(v,R.id.label_ink,false);visible(v,R.id.name,true);
                fixed(v,R.id.name,title+" "+count+"次"+(pending?" 待同步":""),fg,11);
            }
        }else{
            int rowHeight=Math.min(78,(space-(shown-1))/shown);
            int gap=Math.max(0,(rowHeight-48)/2);
            v.setViewPadding(R.id.entry,0,px(gap),px(arrowSpace),px(gap));
            if(index>0){
                RemoteViews line=layout(R.layout.widget_electric_rule);
                line.setViewPadding(R.id.line_box,0,0,px(72+index%3*9),0);
                line.setInt(R.id.rule,"setBackgroundColor",(fg&0xffffff)|0x42000000);
                add(line);
            }
        }
        v.setImageViewBitmap(R.id.action_fill,stampFill(button,checked,repeat,word));
        fixed(v,R.id.right,punk()?"":checked?"✓ 已打":repeat?"＋再打":word,Color.WHITE,12);
        v.setContentDescription(R.id.right,title+"，"+countText+"，"+(count>0&&!multi?"取消打卡":label));
        v.setOnClickPendingIntent(R.id.entry,open(null));
        v.setOnClickPendingIntent(R.id.right,stamp);
        add(v);
    }

    private void timer(){
        SharedPreferences p=FocusClock.prefs(c);
        String version=p.getString("version","");
        boolean active=!version.isEmpty();
        if(active){
            try{if(!owner.equals(new JSONArray(version).getString(0))){empty("打开应用刷新");return;}}
            catch(JSONException e){empty("打开应用刷新");return;}
        }
        long end=p.getLong("end",0);
        boolean running=active && end>System.currentTimeMillis();
        boolean expired=active && end>0 && !running;
        boolean strip=height<92;
        RemoteViews v=layout(strip?R.layout.widget_clock_strip:punk()?R.layout.widget_neon:ink()?R.layout.widget_classic:journal()?R.layout.widget_script:R.layout.widget_clock);
        int room=strip?0:px(Math.max(0,(width-(int)(side()*(punk()?.52f:.64f)))/2));
        v.setViewPadding(R.id.clock_title,room,0,room,0);
        String label=active?p.getString("label","专注"):"准备专注";
        String state=expired?"已结束":!active?"待开始":running?"计时中":"已暂停";
        boolean showTask=!strip && !hide && active && !expired && side()>=160 && !label.equals(state);
        fixed(v,R.id.clock_title,state,journal()?0xff66513c:fg,showTask?10:side()<130?10:12);
        if(!strip){
            visible(v,R.id.clock_task,showTask);
            if(showTask){
                fixed(v,R.id.clock_task,label,fg,11);
                v.setViewPadding(R.id.clock_task,room,0,room,0);
            }
        }
        v.setContentDescription(R.id.clock_title,hide?state:state+" "+label);
        visible(v,R.id.clock_title,true);
        if(strip || punk())visible(v,R.id.clock_ink,false);
        visible(v,R.id.countdown,running);
        visible(v,R.id.stopped,!running);
        if(running){
            v.setTextColor(R.id.countdown,accent);
            v.setChronometerCountDown(R.id.countdown,true);
            v.setChronometer(R.id.countdown,SystemClock.elapsedRealtime()+end-System.currentTimeMillis(),null,true);
        }else{
            String value=expired?"00:00":String.format(Locale.US,"%02d:00",data.optInt("focusMinutes",25));
            if(active && !expired)try{
                int left=new JSONArray(version).optInt(4,0);
                value=String.format(Locale.US,"%02d:%02d",left/60,left%60);
            }catch(JSONException ignored){}
            text(v,R.id.stopped,value,accent,20);
            if(punk())lettering(v,R.id.clock_ink,R.id.stopped,value,strip?16:Math.min(32,side()/6),
                strip?width-74:side()*3/5,accent,true,false);
        }
        String action=expired?"查看":!active?"开始专注":running?"暂停":"继续";
        if(!strip)fixed(v,R.id.toggle,expired?"查看":running?"Ⅱ":"▶",punk()?0xffffdef2:Color.WHITE,expired?13:17);
        int toggle=strip?R.id.strip_action:R.id.toggle;
        if(strip && hide)v.setContentDescription(toggle,state+" "+action);
        else if(!strip)v.setContentDescription(toggle,action);
        if(strip)fixed(v,R.id.clock_title,state+(running?" Ⅱ":" ▶"),fg,10);
        int digits=Math.min(34,Math.round(side()*(punk() && side()<145?.16f:.19f)));
        if(!dial())digits=strip?14:17;
        if(running && end-System.currentTimeMillis()>=3600000)digits=digits*2/3;
        v.setTextViewTextSize(R.id.countdown,TypedValue.COMPLEX_UNIT_DIP,digits);
        v.setTextViewTextSize(R.id.stopped,TypedValue.COMPLEX_UNIT_DIP,digits);
        visible(v,R.id.stop,active && !expired);
        fixed(v,R.id.stop,"■",punk()?0xffffdef2:Color.WHITE,17);
        if(!strip){
            if(journal()){
                v.setTextColor(R.id.stopped,0xff603720);
                v.setTextColor(R.id.countdown,0xff603720);
            }
            int controlColor=punk()?0xffff319c:ink()?0xff255347:journal()?0xff304524:0xff555acb;
            v.setTextColor(R.id.toggle,controlColor);
            v.setTextColor(R.id.stop,controlColor);
        }
        v.setContentDescription(R.id.stop,"结束");
        v.setOnClickPendingIntent(toggle,FocusClock.control(c,expired?"open":!active?"start":running?"pause":"resume",11));
        v.setOnClickPendingIntent(R.id.stop,FocusClock.control(c,"end",12));
        view.setOnClickPendingIntent(R.id.widget_card,FocusClock.control(c,"open",10));
        add(v);
    }
}
