import sharp from 'sharp';
import {PNG} from 'pngjs';
import {checkedWebp} from './catalog-variants.mjs';

// Keep WebP in the Studio library. Older consumers expect PNG, so create an
// ephemeral copy only at that boundary, never a replacement for the source.
export async function pngPicture(pic){
  if(pic?.mime!=='image/webp')return pic;
  const input=checkedWebp(pic.bytes.toString('base64'),256);
  const data=await sharp(input,{limitInputPixels:256*256,failOn:'error'})
    .ensureAlpha().raw().toBuffer();
  // libvips' PNG encoder adds a density chunk. The legacy export format
  // permits only a single RGBA header, image data and the end marker.
  const bytes=PNG.sync.write({width:256,height:256,data},{deflateLevel:3});
  return {mime:'image/png',bytes};
}
