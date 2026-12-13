// Local maintenance only. Copy validated thumbnails without recompressing
// them or ever moving, deleting, or replacing the original drawings.
import {checkCatalog} from './catalog.mjs';

const {published, copied} = checkCatalog({sync:true});
console.log(`共 ${published} 张公开 256 × 256 图标，本次补充 ${copied} 张。`);
