import {randomBytes,randomInt} from 'node:crypto';
import {PNG} from 'pngjs';
import {check} from './validation.mjs';

// Simple stroke glyphs, rendered locally without fonts, SVG or remote calls.
// Only pixels leave the server. No equation, answer or image metadata.
const glyphs={
  0:['103041463717060110'],1:['012027','0737'],2:['01103041430747'],
  3:['004023','234446371706'],4:['3037','300545'],
  5:['400003334446371706'],6:['3010030617374644331304'],
  7:['00404117'],8:['103041423313020110','133344463717060413'],
  9:['4333130201103041453617'],
  '+':['0343','2125'],'-':['0343'],'=':['0242','0545'],'?':['011030414225','2727']
};
function draw({left,right,operator}){
  const png=new PNG({width:240,height:64});
  for(let i=0;i<png.data.length;i+=4)png.data.set([243,247,255,255],i);
  const text=left+operator+right+'=?';
  const step=31;
  for(const [i,char] of [...text].entries()){
    const ox=120+(i-(text.length-1)/2)*step-10+randomInt(-2,3),oy=13+randomInt(-3,4);
    const slant=randomInt(-6,7)/10;
    const ink=[randomInt(15,56),randomInt(48,92),randomInt(92,156)];
    for(const stroke of glyphs[char]){
      let a,b;
      for(let j=0;j<stroke.length;j+=2){
        const x=ox+Number(stroke[j])*5+(Number(stroke[j+1])-3)*slant,y=oy+Number(stroke[j+1])*5.4;
        if(j){
          const dx=x-a,dy=y-b,len=dx*dx+dy*dy;
          for(let v=Math.floor(Math.min(b,y)-3);v<=Math.max(b,y)+3;v++){
            for(let u=Math.floor(Math.min(a,x)-3);u<=Math.max(a,x)+3;u++){
              const t=len?Math.max(0,Math.min(1,((u-a)*dx+(v-b)*dy)/len)):0;
              const amount=Math.min(1,2.9-Math.hypot(u-a-t*dx,v-b-t*dy));
              if(amount<=0)continue;
              for(let k=0;k<3;k++){
                const p=(v*png.width+u)*4+k;
                png.data[p]=Math.round(png.data[p]*(1-amount)+ink[k]*amount);
              }
            }
          }
        }
        a=x;b=y;
      }
    }
  }
  return PNG.sync.write(png,{colorType:2}).toString('base64');
}

function problem(){
  const operator=randomInt(2)?'+':'-';
  const left=randomInt(11,90);
  return {left,operator,right:randomInt(2,operator==='+'?100-left:left+1)};
}

export function challenges(now,generate=problem){
  // One live equation per account; bounded, short-lived, process-local state.
  const tickets=new Map(),rates=new Map();
  function issue(user,ip){
    const time=now();
    for(const [id,item] of tickets)if(item.expires<=time)tickets.delete(id);
    for(const [key,value] of rates)if(value.end<=time)rates.delete(key);
    check(tickets.size<2048 && rates.size<8192,'请稍后再试',503,'BUSY');
    for(const key of [ip,user.id]){
      const rate=rates.get(key)??{end:time+60000,count:0};
      check(++rate.count<=8,'请稍后再获取验证码',429,'RATE_LIMIT');
      rates.set(key,rate);
    }
    for(const [id,item] of tickets)if(item.user===user.id)tickets.delete(id);
    const id=randomBytes(16).toString('hex'),expires=time+180000;
    const {left,right,operator}=generate();
    const answer=operator==='+'?left+right:left-right;
    const image=draw({left,right,operator});
    tickets.set(id,{expires,answer,user:user.id,ip});
    return {id,image,expiresAt:new Date(expires).toISOString()};
  }
  function consume(user,ip,headers){
    const id=headers['x-icon-challenge'],answer=headers['x-icon-answer'];
    const ticket=tickets.get(id);
    // Consume before the first await, including on a wrong or expired answer.
    tickets.delete(id);
    check(ticket && ticket.user===user.id && ticket.ip===ip && ticket.expires>now() &&
      typeof answer==='string' && /^\d{1,2}$/.test(answer) && Number(answer)===ticket.answer,
      '验证码错误或已过期，请换一道题再试',400,'CHALLENGE_INVALID');
  }
  return {issue,consume};
}
