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

// Project originals v2 kept its source PNG IDs when the Docker renderer
// fixed three frames. Match both past distributions, scoped to the project.
export const originalFrames=new Map([
  ['dashy',['674e1f52bfc4558207c9a6981c5abb245b52d1a6b057a75e38e0816a0e76f5ef',
    'd27c596056dbcbc7c06a26df227b8f2583bd8e7a19af35e9010a670d89cdfa38']],
  ['dockercopilot',['5f6f804270e5e7f31aadd1191923d1d53be1bbf42ec9e2e31646ecbc82c2aabe',
    'c173b0b36bdff097beb7f8478ddb0864bedcd865998948ac68d4d6fc9b17839e']],
  ['songloft',['b3eca91d725fdfb24ded14c729644b4f76070feebd31807aea942c33d48354ec',
    'f0f0a489803a852aaeb50f8d2ac3d0a2e9f172742166d73571f01f8b47f7f54b']]
]);
