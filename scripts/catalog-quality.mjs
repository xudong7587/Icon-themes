// The same frame is used for Studio masters and the thumbnails served to clients.
export function standardFrame({width:w,height:h,data}) {
  if(w!==h || (w!==640 && w!==256))return false;
  const inset=w/32, span=w-2*inset;
  let l=w,r=-1,t=h,b=-1,opaque=0,visible=0,first=w,last=0,top=h,bottom=0;
  for(let y=0,i=3;y<h;y++)for(let x=0;x<w;x++,i+=4){
    const a=data[i];
    if(!a)continue;
    if(x<inset||y<inset||x>=w-inset||y>=h-inset)return false;
    if(a<32)continue;
    if(!(data[i-4]||data[i+4]||data[i-4*w]||data[i+4*w]))return false;
    l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y);
    visible++;
    if(a>=220){
      opaque++;
      first=Math.min(first,x);last=Math.max(last,x);
      top=Math.min(top,y);bottom=Math.max(bottom,y);
    }
  }
  // A pale square around an otherwise opaque icon must not set its scale.
  if(opaque>visible*.7 && Math.max(last-first+1,bottom-top+1)<span*.97)return false;
  return Math.max(r-l+1,b-t+1)===span && Math.abs(l+r+1-w)<=2 && Math.abs(t+b+1-h)<=2;
}
