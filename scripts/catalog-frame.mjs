// Render the three known v2 originals at packaging time. Never normalize a
// personal drawing or a future upstream replacement based on the name alone.
import {PNG} from 'pngjs';
import {prepareIcon} from '../match.mjs';
import {originalFrames,standardFrame} from './catalog-quality.mjs';

export function studioThumbnail(id,input){
  const entry=[...originalFrames].find(([,ids])=>ids[0]===id);
  if(!entry)return input;
  const [key]=entry;
  if(key==='songloft'){
    // The left note defines the left margin but its alpha peaks at 118.
    // Restore its coverage before fitting, or the detached note disappears
    // and the house is scaled up to fill the resulting gap.
    const tile=PNG.sync.read(input,{checkCRC:true});
    for(let y=80;y<120;y++)for(let x=8;x<28;x++){
      const i=4*(256*y+x)+3;
      const a=tile.data[i];
      tile.data[i]=a<8?0:Math.min(255,Math.round(a*255/113));
    }
    if(!standardFrame(tile))throw Error('SongLoft 原标的主体和音符边距异常');
    return PNG.sync.write(tile);
  }
  return prepareIcon(input,input).small;
}
