package com.wensyui.planflow;

public class WidgetMetricsCheck {
    public static void main(String[] args) {
        int cases=0;
        String[] labels={"今日重点","每日计划","重要日","打卡","番茄钟"};
        for(int kind=0;kind<5;kind++)
        for(int width:new int[]{110,128,150,180,240,300,360,420})
        for(int height:new int[]{104,110,130,150,180,230,320,480,640})
        for(int size:new int[]{13,15,17})
        for(float scale:new float[]{1f,1.15f,1.3f,1.6f})
        for(boolean art:new boolean[]{false,true}){
            if(kind==1 && width<240)continue;
            WidgetMetrics m=new WidgetMetrics(kind,width,height,size,scale,art);
            int available=m.available(true,true);
            int count=m.capacity(kind,available,false);
            assert available>=48 && count>=1;
            assert m.inner+2*m.pad+m.gutter==width;
            if(kind==1)assert m.inner>=188;
            if(kind==2 || kind==3){
                String label=labels[kind];
                assert m.headerFont(label,0)*label.length()*1.08<=m.inner-48;
            }
            if(count>1)assert (kind==2?76:m.row)+(count-1)*m.row<=available;
            cases++;
        }
        for(int h:new int[]{180,320,480}){
            WidgetMetrics m=new WidgetMetrics(1,320,h,15,1,true);
            System.out.println("320x"+h+" dp: "+m.capacity(1,m.available(true,true),false)+" slots, "+m.gutter+" dp gutter");
        }
        System.out.println(cases+" size and type combinations passed");
    }
}
