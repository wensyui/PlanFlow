package com.wensyui.planflow;

/** Measurements in launcher dp. A page button occupies the full header height. */
final class WidgetMetrics {
    final int vertical, pad, gutter, inner, row, height;
    final float scale;
    WidgetMetrics(int kind, int width, int height, int size, float fontScale, boolean artwork) {
        this.height=height;
        scale=Math.max(1,Math.min(1.3f,fontScale));
        pad=kind==4?0:width<125?8:width<150?10:width<220?14:16;
        vertical=kind==4 || height<104?0:Math.min(height<150?8:height<205?10:14, (height-96)/2);
        gutter=!artwork?0:kind==1?Math.min(width/5,Math.max(0,width-188-2*pad)):
            0;
        inner=width-2*pad-gutter;
        row=Math.max(48,(int)Math.ceil((size*2+4)*1.25f*scale)+6);
    }
    int headerFont(String label, int offset){
        return Math.min(16,Math.max(10,(int)((inner-48-offset)/(label.length()*1.08f))));
    }
    int available(boolean heading, boolean paging) {
        return height-2*vertical-(heading?(paging?48:30):0);
    }
    int capacity(int kind, int space, boolean solo){
        if(solo)return 1;
        if(kind==2 && space>=60)return 1+Math.max(0,(space-76)/row);
        if(kind==3 && inner<195 && space<144)return 1;
        return Math.max(1,space/row);
    }
}
