// Just enough of the EVM to run tools/held-scan's creation code in a test: the instructions that code has, and a staticcall
// answered by `call(to,data)` ({ok,out}, hex without 0x). An instruction it does not know is an error, never a guess.
const M=(1n<<256n)-1n,bytes=h=>Uint8Array.from(h.match(/../g)??[],x=>Number.parseInt(x,16)),hex=u=>Buffer.from(u).toString('hex');
const signed=x=>x>>255n?x-M-1n:x;
/** {ok,out,steps}: what the creation code returns (as hex) or reverts with. A contract over 24,576 bytes is refused, as on chain. */
export function runCreation(codeHex,call){
 const code=bytes(codeHex.replace(/^0x/,'')),st=[];let mem=new Uint8Array(1<<16),ret=new Uint8Array(0),pc=0,steps=0;
 const pop=()=>{if(!st.length)throw Error('stack');return st.pop();},push=v=>st.push(BigInt.asUintN(256,v)),flag=b=>st.push(b?1n:0n);
 const at=(p,n)=>{const e=Number(p)+Number(n);if(e>1<<24)throw Error('memory');if(e>mem.length){const m=new Uint8Array(Math.max(e,mem.length*2));m.set(mem);mem=m;}return Number(p);};
 const copy=(from)=>{const d=pop(),s=Number(pop()),n=Number(pop());const o=at(d,n);for(let i=0;i<n;i++)mem[o+i]=from[s+i]??0;};
 const read=(p,n)=>{const o=at(p,n);return mem.slice(o,o+Number(n));},word=u=>BigInt('0x'+(hex(u)||'0'));
 const jump=to=>{if(code[Number(to)]!==0x5b)throw Error('jump');pc=Number(to);};
 for(;;){
  const op=code[pc++]??0;steps++;if(steps>2e7)throw Error('too long');
  if(op===0x5f){st.push(0n);continue;}
  if(op>=0x60&&op<=0x7f){const n=op-0x5f;st.push(word(code.slice(pc,pc+n)));pc+=n;continue;}
  if(op>=0x80&&op<=0x8f){st.push(st[st.length-1-(op-0x80)]);continue;}
  if(op>=0x90&&op<=0x9f){const a=st.length-1,b=a-(op-0x8f);[st[a],st[b]]=[st[b],st[a]];continue;}
  switch(op){
   case 0x01:push(pop()+pop());break;case 0x02:push(pop()*pop());break;case 0x03:{const a=pop();push(a-pop());break;}case 0x04:{const a=pop(),b=pop();push(b?a/b:0n);break;}
   case 0x10:{const a=pop();flag(a<pop());break;}case 0x11:{const a=pop();flag(a>pop());break;}case 0x12:{const a=signed(pop());flag(a<signed(pop()));break;}case 0x13:{const a=signed(pop());flag(a>signed(pop()));break;}
   case 0x14:flag(pop()===pop());break;case 0x15:flag(pop()===0n);break;case 0x16:push(pop()&pop());break;case 0x17:push(pop()|pop());break;case 0x18:push(pop()^pop());break;case 0x19:push(pop()^M);break;
   case 0x1b:{const n=pop(),v=pop();push(n>255n?0n:v<<n);break;}case 0x1c:{const n=pop(),v=pop();push(n>255n?0n:v>>n);break;}
   case 0x34:case 0x36:st.push(0n);break;case 0x37:copy(new Uint8Array(0));break;case 0x38:push(BigInt(code.length));break;case 0x39:copy(code);break;case 0x3d:push(BigInt(ret.length));break;case 0x3e:copy(ret);break;case 0x5a:push(1n<<40n);break;case 0x3b:pop();st.push(1n);break;
   case 0x50:pop();break;case 0x51:push(word(read(pop(),32)));break;case 0x52:{const p=at(pop(),32);mem.set(bytes(pop().toString(16).padStart(64,'0')),p);break;}case 0x53:{const p=at(pop(),1);mem[p]=Number(pop()&255n);break;}
   case 0x56:jump(pop());break;case 0x57:{const to=pop();if(pop())jump(to);break;}case 0x5b:break;case 0x5e:{const d=pop(),s=pop(),n=pop(),u=read(s,n);mem.set(u,at(d,n));break;}
   case 0xfa:{pop();const to=pop(),i=pop(),n=pop(),o=pop(),m=Number(pop()),r=call('0x'+to.toString(16).padStart(40,'0'),hex(read(i,n)));ret=bytes(r.out);const p=at(o,m);mem.set(ret.slice(0,m),p);flag(r.ok);break;}
   case 0xf3:case 0xfd:{const p=pop(),out=read(p,pop());if(op===0xf3&&out.length>24576)return {ok:false,out:'',steps};return {ok:op===0xf3,out:hex(out),steps};}
   default:throw Error('no such instruction here: 0x'+op.toString(16)+' at '+(pc-1));
  }
 }
}
