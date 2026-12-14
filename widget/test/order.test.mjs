import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeOrder} from '../src/order.js';

const themes=Object.freeze(['a','b','c','d','e'].map(id=>({id})));
const names=list=>list.map(t=>t.id).join('');

test('内置主题顺序只认已有标识，删除重复项，新主题排在末尾',async()=>{
  for(const [saved,want] of [[['c',{},'retired','b','c',null],'cbade'],[null,'abcde'],['cb','abcde']]){
    const order=makeOrder({cache:{get:async()=>saved}});
    await order.load();
    assert.equal(names(order.list(themes)),want);
    assert.equal(names(order.list(themes)),want);
    assert.equal(names(themes),'abcde');
  }
});

test('按键按当前网格宽度调整顺序，保留焦点，保存后重新打开',async()=>{
  const cache=new Map(), positions=[];
  let columns=2, focused=0, scrolled=0;
  const panel={cache,draw(){positions.push(names(order.list(themes)))}};
  const order=makeOrder(panel);
  const handle={
    closest:()=>({querySelectorAll:()=>themes.map((_,i)=>({offsetTop:Math.floor(i/columns)*100}))}),
    focus(){focused++},scrollIntoView(){scrolled++}
  };
  const press=key=>order.key({key,currentTarget:handle,preventDefault(){},stopPropagation(){}},themes[1]);
  order.list(themes);
  press('ArrowUp');
  press('ArrowDown');
  press('ArrowDown');
  press('ArrowDown');
  columns=1;
  press('ArrowUp');
  press('ArrowLeft');
  press('ArrowRight');
  assert.deepEqual(positions,['acdbe','acdeb','acdbe','acbde','acdbe']);
  assert.equal(focused,positions.length);
  assert.equal(scrolled,focused);
  order.destroy();
  press('Home');
  await new Promise(resolve=>setImmediate(resolve));
  const reopened=makeOrder(panel);
  await reopened.load();
  assert.equal(names(reopened.list(themes)),positions.at(-1));
  assert.equal(cache.size,1);
});
