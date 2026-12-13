import {useLayoutEffect, useRef} from 'react';
import {createRoot} from 'react-dom/client';
import {configureStudio, useStudioAppearance} from './public/appearance/AppearancePicker';
import {StudioAppearancePicker} from './public/appearance/Studio';
import {createGlassDock} from './public/appearance/dock-glass';
import {SquaresFour,Storefront,PencilSimple,GearSix} from '@phosphor-icons/react';

configureStudio({storagePrefix:'sunny-board'});
function Appearance(){
  const {dock}=useStudioAppearance();
  const controller=useRef<ReturnType<typeof createGlassDock>|null>(null);
  const current=useRef(dock);
  useLayoutEffect(()=>{
    const nav=document.querySelector<HTMLElement>('.primary-nav')!;
    const breakpoint=matchMedia('(max-width: 960px)');
    function sync(){
      controller.current?.dispose();
      controller.current=breakpoint.matches?createGlassDock(nav,current.current):null;
    }
    sync();
    breakpoint.addEventListener('change',sync);
    return ()=>{controller.current?.dispose();breakpoint.removeEventListener('change',sync)};
  },[]);
  useLayoutEffect(()=>{current.current=dock;controller.current?.update(dock)},[dock]);
  return <StudioAppearancePicker sample={<>
    <button aria-current="page"><SquaresFour/><span>我的主题</span></button>
    <button><Storefront/></button><button><PencilSimple/></button><button><GearSix/></button>
  </>}/>;
}
createRoot(document.querySelector('#appearance')!).render(<Appearance/>);
