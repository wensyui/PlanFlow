package com.wensyui.planflow;

import android.content.Context;
import android.graphics.*;

final class WidgetArt {
 // Theme and artwork indices follow the four columns and atlas cells of the studio.
 static Bitmap draw(Context c,int k,int part,int w,int h,float radius,int bg,boolean art,int event,boolean compactHeart,float countColumn){
  boolean square=part==2;
  Bitmap out=Bitmap.createBitmap(w,h,Bitmap.Config.ARGB_8888);
  Canvas cv=new Canvas(out);
  Path clip=new Path();clip.addRoundRect(new RectF(0,0,w,h),radius,radius,Path.Direction.CW);cv.clipPath(clip);
  cv.drawColor(bg);
  if(!art)return out;
  Paint p=new Paint(3);
  if(k==3&&part==2){
   int size=Math.min(w,h);image(c,cv,R.drawable.dial,1,0,(w-size)/2,(h-size)/2,size,255);
  }else if(k==3){
   if(part==0){
    int d=Math.min(Math.round(w*.56f),h);
    cv.save();cv.clipRect(w-d,0,w,d*.49f);
    image(c,cv,R.drawable.pink,2,2,w-d,0,d,255);
    fade(cv,w,h,bg,w-d,w-d*.65f);
    vertical(cv,w,bg,d*.23f,d*.49f);cv.restore();
   }else if(part==1 || part==4){
    float fraction=part==1?(compactHeart?.52f:.69f):.82f;
    int size=Math.round(Math.min(h*(part==1?1.04f:1.24f),Math.min(w,w*fraction+Math.max(0,h-w)*.28f)));
    int y=part==1 || countColumn>0?h-size:h/2-size/2;
    cv.save();cv.clipRect(w-size,y,w,y+size);
    image(c,cv,R.drawable.pink,2,part==4?3:1,w-size,y,size,245);
    fade(cv,w,h,bg,w-size,w-size*.56f);
    vertical(cv,w,bg,y+size*.32f,y);
    if(part==4 && countColumn>0){
     // Only quiet the texture under the number column, keeping the chrome around the actions.
     float center=countColumn*w,band=Math.min(w*.19f,w-center);
     p.setShader(new LinearGradient(center-band,0,center+band,0,
         new int[]{bg&0xffffff,(bg&0xffffff)|0xd9000000,bg&0xffffff},null,Shader.TileMode.CLAMP));
     cv.drawRect(0,0,w,h,p);p.setShader(null);
    }else if(part==4)vertical(cv,w,bg,y+size*.7f,y+size);
    cv.restore();
   }else{
    scheduleArt(c,cv,w,h);
   }
   p.setShader(null);p.setStyle(Paint.Style.STROKE);p.setStrokeWidth(3);p.setColor(0xafff91cc);
   cv.drawRoundRect(1,1,w-1,h-1,radius,radius,p);
  }else if(k==1){
   // Paper, flowers and the bookmark are separate from text.
   p.setColor(0x1c997142);
   for(int x=9;x<w;x+=22)for(int y=9;y<h;y+=22)cv.drawCircle(x,y,1.2f,p);
   if(part!=2){
    image(c,cv,R.drawable.nature,2,3,0,h-w,w,part==1?115:part==3?34:25);
    vertical(cv,w,bg,h-w*.31f,h-w*.62f);
   }
   if(part==0){
    int size=Math.min(Math.round(w*.27f),Math.round(h*.42f));
    cv.save();cv.rotate(10,w-size/2f-9,size/2f);
    cv.clipRect(w-size-9,0,w,size*.89f);image(c,cv,R.drawable.stickers,3,5,w-size-9,0,size,255);cv.restore();
    ribbon(cv,p,0xffb35734);

   }
   if(part==4){
    int d=Math.min(w/2,h/2);
    image(c,cv,R.drawable.stickers,3,4,w>h*2?(w-d)/2:w-d,h/5,d,220);
   }
   if((part==1 || part==4) && w<=h*1.4f){
    cv.save();cv.rotate(-9,w-40,24);
    p.setColor(0x48cbbb87);cv.drawRect(w-92,4,w+6,36,p);
    p.setColor(0x50fff9ed);p.setStrokeWidth(6);
    for(int x=w-90;x<w;x+=15)cv.drawLine(x,35,x+19,5,p);
    cv.restore();
   }
   if(part==1){
    int size=Math.min(h,Math.round(w*.55f));
    image(c,cv,R.drawable.dates,2,event,w-size,h-size,size,255);
   }
   if(part==3){
    ribbon(cv,p,0xff637347);

   }
   p.reset();p.setAntiAlias(true);
   p.setColor(0xff985a36);p.setStyle(Paint.Style.STROKE);p.setStrokeWidth(2);p.setPathEffect(new DashPathEffect(new float[]{11,6,5,8,8,6,13,7},0));
   Path seam=new Path();
   float cr=Math.max(13,radius-8);
   seam.moveTo(cr+9,9);seam.cubicTo(w*.28f,20,w*.65f,2,w-cr-9,10);
   seam.quadTo(w-8,6,w-9,cr+9);seam.cubicTo(w-21,h*.32f,w-1,h*.66f,w-10,h-cr-9);
   seam.quadTo(w-7,h-8,w-cr-9,h-9);seam.cubicTo(w*.72f,h-20,w*.31f,h-1,cr+9,h-11);
   seam.quadTo(6,h-6,9,h-cr-9);seam.cubicTo(19,h*.65f,1,h*.35f,10,cr+9);
   seam.quadTo(7,7,cr+9,9);cv.drawPath(seam,p);
  }else if(k==2){
   // The pavilion lies near (82%,55%) of the upper-right atlas tile.
   int size=part==2?w:Math.min(w,Math.round(h*1.25f));
   int y=part==3?h-size:0;
   image(c,cv,R.drawable.nature,2,1,w-size,y,size,part==2?95:part==1?200:52);
   if(part==3)vertical(cv,w,bg,y+size*.31f,y);
   else if(h>size)vertical(cv,w,bg,size*.7f,size);
   if(!square)fade(cv,w,h,0xfffff6de,w-size,w-size*.08f);
   else fade(cv,w,h,0xddfff6de,0,w*.65f);
   p.setColor(0x99877346);p.setStyle(Paint.Style.STROKE);p.setStrokeWidth(1.5f);
   cv.drawRoundRect(7,7,w-7,h-7,24,24,p);cv.drawRoundRect(11,11,w-11,h-11,20,20,p);
  }else if(part!=2 && part!=4){
   int size=part==3?Math.min(w,Math.round(h*1.3f)):part==0?Math.min(w,2*h):w;
   image(c,cv,R.drawable.nature,2,0,w-size,h-size,size,part==1?242:part==3?66:48);
   if(part!=1 || h>w)vertical(cv,w,bg,h-size*.15f,h-size*.63f);
   if(!square)fade(cv,w,h,0xfff4f5ff,w-size,w-size*.22f);
  }
  if(part==2 && k!=3){
   cv.scale(w/150f,w/150f);
   float dialScale=k==1?.88f:.92f;
   cv.scale(dialScale,dialScale,75,75);
   p.reset();p.setAntiAlias(true);p.setStyle(Paint.Style.STROKE);
   if(k==1){
    p.setColor(0xff54643b);p.setStrokeWidth(1.9f);
    cv.drawPath(androidx.core.graphics.PathParser.createPathFromPathData("M76 4C113 1 147 33 145 77S111 144 75 146C36 148 2 117 5 71S42 3 84 5"),p);
    p.setColor(0xff95714a);p.setStrokeWidth(1.4f);
    p.setPathEffect(new DashPathEffect(new float[]{5,4,2,5},0));
    cv.drawPath(androidx.core.graphics.PathParser.createPathFromPathData("M70 11C112 5 139 42 138 76S110 141 72 139S10 113 11 73S39 12 70 11"),p);
   }else{
    p.setStyle(Paint.Style.FILL);
    p.setColor(k==2?0xeed8dbc7:bg);cv.drawCircle(75,75,64,p);
    p.setStyle(Paint.Style.STROKE);p.setAlpha(255);p.setStrokeWidth(6);
    int[] colors=k==2?new int[]{0xff255347,0xff668471,0xff264237,0xffd3dac8}:new int[]{0xff5956cc,0xffa2abff,0xff7762e1,0xffdedfff};
    p.setShader(k==2?new SweepGradient(75,75,colors,null):
        new SweepGradient(75,75,new int[]{0xff5956cc,0xff5956cc,0xffdedfff,0xffdedfff},new float[]{0,.85f,.851f,1}));
    cv.rotate(-90,75,75);cv.drawCircle(75,75,64,p);
   }
  }
  return out;
 }
 // 18 x 20 dp, rotated around the centre, with a one-dp bleed.
 static Bitmap daySeal(){
  Bitmap out=Bitmap.createBitmap(80,88,Bitmap.Config.ARGB_8888);
  Canvas cv=new Canvas(out);
  cv.scale(4,4);cv.rotate(-6,10,11);
  Paint p=new Paint(Paint.ANTI_ALIAS_FLAG);
  p.setColor(0xffa63e2b);cv.drawRoundRect(1,1,19,21,3,3,p);
  p.setTextAlign(Paint.Align.CENTER);p.setTextSize(13);p.setTypeface(Typeface.SERIF);
  p.setColor(Color.WHITE);cv.drawText("吉",10,16,p);
  return out;
 }
 static void vertical(Canvas cv,int w,int bg,float clear,float solid){
  Paint p=new Paint();
  p.setShader(new LinearGradient(0,clear,0,solid,bg&0xffffff,bg,Shader.TileMode.CLAMP));
  cv.drawRect(0,0,w,cv.getHeight(),p);
 }
 static void fade(Canvas cv,int w,int h,int color,float start,float end){
  Paint p=new Paint();
  p.setShader(new LinearGradient(start,0,end,0,color,color&0xffffff,Shader.TileMode.CLAMP));
  cv.drawRect(0,0,w,h,p);
 }
 static void ribbon(Canvas cv,Paint p,int color){
  p.setColor(color);Path path=new Path();
  cv.save();cv.translate(12,1);cv.rotate(-7,34,34);
  path.moveTo(20,4);path.quadTo(34,1,50,4);path.quadTo(49,28,53,67);
  path.lineTo(36,52);path.lineTo(22,68);path.quadTo(19,37,20,4);path.close();
  cv.drawPath(path,p);
  Paint thread=new Paint(Paint.ANTI_ALIAS_FLAG);
  thread.setStyle(Paint.Style.STROKE);thread.setColor(0xddffe9bc);thread.setStrokeWidth(1.5f);
  thread.setPathEffect(new DashPathEffect(new float[]{4,4},0));
  cv.drawPath(androidx.core.graphics.PathParser.createPathFromPathData(
      "M26 56Q23 28 25 9L45 8Q44 28 47 55L36 46Z"),thread);
  thread.setPathEffect(null);thread.setColor(0x994f321f);thread.setStrokeWidth(2);
  cv.drawPath(path,thread);cv.restore();
 }
 // Filter only the sampled time patches. Feather the mask into the untouched artwork.
 // Preserve both corners. Only the unillustrated texture between them can extend.
 static void scheduleArt(Context c,Canvas cv,int w,int h){
  BitmapFactory.Options opt=new BitmapFactory.Options();opt.inScaled=false;
  Bitmap atlas=BitmapFactory.decodeResource(c.getResources(),R.drawable.pink,opt);
  int edge=atlas.getWidth()/2-1,side=Math.min(w,h);
  Paint paint=new Paint(Paint.FILTER_BITMAP_FLAG);
  if(w>=h){
   int split=edge/3,x=w-side+side/3;
   cv.drawBitmap(atlas,new Rect(1,1,split,edge),new Rect(0,0,x,h),paint);
   cv.drawBitmap(atlas,new Rect(split,1,edge,edge),new Rect(x,0,w,h),paint);
  }else{
   int a=Math.round(edge*.42f),b=Math.round(edge*.55f);
   int top=Math.round(w*.42f),bottom=h-Math.round(w*.45f);
   cv.drawBitmap(atlas,new Rect(1,1,edge,a),new Rect(0,0,w,top),paint);
   int bands=Math.max(1,Math.round(((bottom-top)/(.13f*w)-1)/2)*2+1);
   for(int n=0;n<bands;n++){
    int y=top+(bottom-top)*n/bands,end=top+(bottom-top)*(n+1)/bands;
    cv.save();
    if(n%2==1){cv.translate(0,y+end);cv.scale(1,-1);}
    cv.drawBitmap(atlas,new Rect(1,a,edge,b),new Rect(0,y,w,end),paint);
    cv.restore();
   }
   cv.drawBitmap(atlas,new Rect(1,b,edge,edge),new Rect(0,bottom,w,h),paint);
  }
  atlas.recycle();
 }
 static void softenTimes(Bitmap paper,java.util.List<RectF> patches,float scale,int tint){
  Canvas cv=new Canvas(paper);
  Paint filter=new Paint(Paint.FILTER_BITMAP_FLAG);
  for(RectF area:patches){
   Rect src=new Rect(Math.round(area.left*scale),Math.round(area.top*scale),Math.round(area.right*scale),Math.round(area.bottom*scale));
   if(!src.intersect(0,0,paper.getWidth(),paper.getHeight()))continue;
   Bitmap small=Bitmap.createBitmap(Math.max(1,src.width()/12),Math.max(1,src.height()/12),Bitmap.Config.ARGB_8888);
   new Canvas(small).drawBitmap(paper,src,new Rect(0,0,small.getWidth(),small.getHeight()),filter);
   cv.saveLayer(new RectF(src),null);
   cv.drawBitmap(small,null,src,filter);
   if(tint!=0){
    Paint wash=new Paint();
    wash.setColor((tint&0xffffff)|0x85000000);
    cv.drawRect(src,wash);
   }
   Paint mask=new Paint();
   mask.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.DST_IN));
   cv.translate(src.exactCenterX(),src.exactCenterY());cv.scale(src.width()/2f,src.height()/2f);
   mask.setShader(new RadialGradient(0,0,1,new int[]{0xeeffffff,0xddffffff,0},new float[]{0,tint==0?.57f:.76f,1},Shader.TileMode.CLAMP));
   cv.drawRect(-1,-1,1,1,mask);cv.restore();small.recycle();
  }
 }
 // Only the short labels use packaged glyphs. The launcher still owns layout and actions.
 // Use separate text layers so launcher font overrides cannot replace theme glyphs.
 static Bitmap focusLine(Context c,int width,int height,String left,String right,int font,int color,
                         int sp,boolean center,boolean neon,boolean highlight,boolean wrap){
  float density=c.getResources().getDisplayMetrics().density;
  int w=Math.max(1,Math.round(width*density)),h=Math.max(1,Math.round(height*density));
  Bitmap b=Bitmap.createBitmap(w,h,Bitmap.Config.ARGB_8888);
  Canvas cv=new Canvas(b);
  android.text.TextPaint p=new android.text.TextPaint(Paint.ANTI_ALIAS_FLAG);
  p.setTypeface(androidx.core.content.res.ResourcesCompat.getFont(c,font));
  p.setColor(color);p.setTextSize(Math.min(sp,height*.76f)*density);
  int margin=Math.round((neon?5:2)*density);
  if(!right.isEmpty()){
   float x=w-margin-p.measureText(right);
   cv.drawText(right,x,(h-p.ascent()-p.descent())/2,p);
   w=Math.round(x-4*density);
  }
  if(neon){
   p.setTextSkewX(-.11f);
   p.setShadowLayer(3*density,0,0,0xffff0087);
  }
  int room=Math.max(1,w-2*margin);
  if(wrap && p.measureText(left)>room && p.measureText(left)<=room*1.25f)
   p.setTextSize(p.getTextSize()*(room-density)/p.measureText(left));
  boolean two=wrap && height>=32 && p.measureText(left)>room;
  if(two)p.setTextSize(Math.min(p.getTextSize(),h*.36f));
  if(p.measureText(left)>room*(two?2:1))
   p.setTextSize(Math.max(10*density,p.getTextSize()*room*(two?2:1)/p.measureText(left)));
  android.text.StaticLayout layout;
  while(true){
   layout=android.text.StaticLayout.Builder.obtain(left,0,left.length(),p,room)
       .setAlignment(center?android.text.Layout.Alignment.ALIGN_CENTER:android.text.Layout.Alignment.ALIGN_NORMAL)
       .setBreakStrategy(android.text.Layout.BREAK_STRATEGY_BALANCED)
       .setMaxLines(two?2:1).setIncludePad(false).setEllipsize(android.text.TextUtils.TruncateAt.END).build();
   if(!wrap || p.getTextSize()<=11*density ||
      (layout.getEllipsisCount(layout.getLineCount()-1)==0 && layout.getHeight()<=h))break;
   p.setTextSize(Math.max(11*density,p.getTextSize()-density*.5f));
  }
  cv.translate(margin,(h-layout.getHeight())/2f);
  if(highlight){
   Paint marker=new Paint(Paint.ANTI_ALIAS_FLAG);
   marker.setStrokeWidth(4*density);marker.setColor(0xaaffc642);
   for(int n=0;n<layout.getLineCount();n++){
    float y=layout.getLineBottom(n)-density*2;
    cv.drawLine(layout.getLineLeft(n),y,layout.getLineRight(n),y-density*1.6f,marker);
   }
  }
  layout.draw(cv);
  return b;
 }
 static Bitmap title(Context c,String text,int font,int color,int dp,int room,int lines,boolean slant){
  float density=c.getResources().getDisplayMetrics().density;
  android.text.TextPaint pen=new android.text.TextPaint(Paint.ANTI_ALIAS_FLAG);
  pen.setTypeface(androidx.core.content.res.ResourcesCompat.getFont(c,font));
  pen.setColor(color);
  if(slant)pen.setTextSkewX(-.12f);
  int padding=Math.round(density*(slant?3:1));
  int width=Math.max(1,Math.round(room*density)-2*padding);
  pen.setTextSize(dp*density);
  if(pen.measureText(text)>width*lines)
   pen.setTextSize(Math.max(10*density,pen.getTextSize()*width*lines/pen.measureText(text)));
  android.text.StaticLayout layout=android.text.StaticLayout.Builder.obtain(text,0,text.length(),pen,width)
      .setMaxLines(lines).setEllipsize(android.text.TextUtils.TruncateAt.END).setIncludePad(false).build();
  Bitmap b=Bitmap.createBitmap(width+2*padding,Math.max(1,layout.getHeight()),Bitmap.Config.ARGB_8888);
  Canvas cv=new Canvas(b);cv.translate(padding,0);layout.draw(cv);
  return b;
 }
 static Bitmap amount(Context c,String label,int font,int digits,int color,int dp,int room,boolean slant){
  java.util.regex.Matcher m=java.util.regex.Pattern.compile("[0-9]+").matcher(label);
  if(!m.find())return title(c,label,font,color,Math.min(dp,24),room,1,slant);
  String prefix=label.substring(0,m.start()).trim(),suffix=label.substring(m.end()).trim();
  Paint big=new Paint(Paint.ANTI_ALIAS_FLAG),small=new Paint(Paint.ANTI_ALIAS_FLAG);
  big.setTypeface(androidx.core.content.res.ResourcesCompat.getFont(c,digits));
  small.setTypeface(androidx.core.content.res.ResourcesCompat.getFont(c,font));
  big.setColor(color);small.setColor(color);
  if(slant)big.setTextSkewX(-.13f);
  float d=c.getResources().getDisplayMetrics().density;
  small.setTextSize(Math.min(14,Math.max(10,dp*.34f))*d);
  float left=prefix.isEmpty()?0:small.measureText(prefix)+3*d;
  float right=suffix.isEmpty()?0:small.measureText(suffix)+3*d;
  big.setTextSize(dp*d);
  float fit=(room*d-left-right-3*d)/(big.measureText(m.group())+dp*d*.12f);
  if(fit*dp<11)return title(c,label,font,color,13,room,1,slant);
  big.setTextSize(dp*d*Math.min(1,fit));
  float baseline=d-Math.min(big.ascent(),small.ascent());
  int w=(int)Math.ceil(left+big.measureText(m.group())+big.getTextSize()*.12f+right+2*d);
  Bitmap b=Bitmap.createBitmap(w,(int)Math.ceil(baseline+Math.max(small.descent(),big.descent())+d),Bitmap.Config.ARGB_8888);
  Canvas cv=new Canvas(b);
  cv.drawText(prefix,d,baseline,small);
  cv.drawText(m.group(),d+left,baseline,big);
  cv.drawText(suffix,w-right+2*d,baseline,small);
  return b;
 }
 static Bitmap lettering(Context c,String label,int dp,int limit,int color,boolean glow,boolean outline){
  float density=c.getResources().getDisplayMetrics().density;
  boolean numeric=label.matches("[0-9:]+ *(天|次)?");
  Paint p=new Paint(Paint.ANTI_ALIAS_FLAG);
  p.setTypeface(androidx.core.content.res.ResourcesCompat.getFont(c,numeric?R.font.black:R.font.han700));
  p.setTextSkewX(-.14f);
  String suffix=numeric && label.contains(" ")?label.substring(label.indexOf(' ')):"";
  String main=label.substring(0,label.length()-suffix.length());
  Paint unit=new Paint(Paint.ANTI_ALIAS_FLAG);
  unit.setTypeface(androidx.core.content.res.ResourcesCompat.getFont(c,R.font.han700));
  unit.setTextSize(12);unit.setColor(color);
  float margin=glow?4:outline?2:1;
  float room=limit-2*margin-unit.measureText(suffix);
  p.setTextSize(dp);
  float size=Math.min(dp,room*dp/Math.max(1,p.measureText(main)+dp*.15f));
  if(size<Math.min(12,dp) || size<dp*.65f)return null;
  p.setTextSize(size);
  float x=margin+size*.03f;
  float w=x+p.measureText(main)+size*.12f+unit.measureText(suffix)+margin;
  float h=size+2*margin;
  Bitmap b=Bitmap.createBitmap((int)Math.ceil(w*density),(int)Math.ceil(h*density),Bitmap.Config.ARGB_8888);
  Canvas canvas=new Canvas(b);canvas.scale(density,density);
  float baseline=h/2-(p.ascent()+p.descent())/2;
  if(outline){
   p.setStyle(Paint.Style.STROKE);p.setStrokeWidth(1.8f);p.setStrokeJoin(Paint.Join.ROUND);
   p.setColor(0xff340016);p.setShadowLayer(1,1,1.5f,0xff420022);
   canvas.drawText(main,x,baseline,p);p.clearShadowLayer();p.setStyle(Paint.Style.FILL);
  }
  p.setColor(color);
  if(glow)p.setShadowLayer(5,0,0,0xffff0087);
  canvas.drawText(main,x,baseline,p);
  canvas.drawText(suffix,x+p.measureText(main),baseline,unit);
  return b;
 }
 static void image(Context c,Canvas cv,int res,int cols,int index,int x,int y,int size,int alpha){
  BitmapFactory.Options opt=new BitmapFactory.Options();opt.inSampleSize=1;opt.inScaled=false;
  Bitmap b=BitmapFactory.decodeResource(c.getResources(),res,opt);
  int d=b.getWidth()/cols,l=index%cols*d,t=index/cols*d;
  Paint p=new Paint(3);p.setAlpha(alpha);
  cv.drawBitmap(b,new Rect(l+1,t+1,l+d-1,t+d-1),new Rect(x,y,x+size,y+size),p);b.recycle();
 }
}
