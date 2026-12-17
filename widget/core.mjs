import {keywords,loadCatalog} from '../scripts/catalog.mjs';

// Bundle only required artwork. Other standard projects, including
// SunnyTV and MediaIndex, arrive in the verified full library.
export function coreCatalog() {
  const keys=new Set([...keywords()].filter(([,row])=>row.required).map(([key])=>key));
  const bundled=loadCatalog().filter(t=>t.platform==='sun' && t.builtin).map(t=>{
    if(t.id!=='sun-macos')return {...t,icons:[]};
    const icons=t.icons.filter(row=>keys.has(row.key));
    if(icons.length!==48 || new Set(icons.map(row=>row.key)).size!==48)throw Error(t.id+' 必选图标不完整');
    return {...t,icons};
  });
  if(bundled.length!==7)throw Error('公共主题不完整');
  return bundled;
}
