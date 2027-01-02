// Original offline scenery. Run with Node and ImageMagick (only to encode raw RGB as WebP).
// node study/art/landscapes.mjs [--draft] [coast|forest]
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
const draft = process.argv.includes('--draft')
const out = resolve(import.meta.dirname,draft ? '../../.checks/sky' : '../images')
mkdirSync(out,{recursive:true})
const W=draft ? 462 : 1320, H=W*2, pi=Math.PI
const map=new Uint8ClampedArray(W*H*3)
const {floor, sin, cos, exp, pow, hypot, max, min, abs, sqrt}=Math
const ink=value=>[value>>16,(value>>8)&255,value&255]
const clamp=a=>max(0,min(a,1))
const mix=(a,b,f)=>[a[0]+(b[0]-a[0])*f,a[1]+(b[1]-a[1])*f,a[2]+(b[2]-a[2])*f]
const add=(a,n)=>[a[0]+n,a[1]+n,a[2]+n]
let seed=12
function rand(){seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296}
const ramp=stops=>{
  const rows=stops.map(([pos,hex])=>[pos,ink(hex)])
  return f=>{
    for(let i=1;i<rows.length;i++) if(f<rows[i][0]) return mix(rows[i-1][1],rows[i][1],clamp((f-rows[i-1][0])/(rows[i][0]-rows[i-1][0])))
    return rows.at(-1)[1]
  }
}
const table=Float32Array.from({length:262144},rand)
const soft=t=>t*t*(3-2*t)
function noise(x,y){
  const a=floor(x), b=floor(y), u=soft(x-a),v=soft(y-b), offset=((b&511)<<9)
  const next=(offset+512)&262143, left=a&511,right=(a+1)&511
  return (1-v)*(table[offset+left]*(1-u)+u*table[offset+right])+v*(table[next+left]*(1-u)+table[next+right]*u)
}
function fb(x,y,n=6,p=.52){
  let f=0,a=.5
  for(let i=0;i<n;i++){
    f+=noise(x,y)*a
    const xx=1.73*x+1.06*y+24.19
    y=1.73*y-1.06*x+39.7;x=xx;a*=p
  }
  return f
}
function pixel(x,y,c,a=1){
  if(x<0||x>=W||y<0||y>=H||a<=0)return
  const k=3*(floor(y)*W+floor(x))
  for(let i=0;i<3;i++)map[k+i]+=(c[i]-map[k+i])*a
}
function get(x,y){
  const k=3*(min(H-1,max(0,floor(y)))*W+min(W-1,max(0,floor(x))))
  return [map[k],map[k+1],map[k+2]]
}
function stroke(x,y,u,v,width,c,a=1){
  const dist=max(1,Math.ceil(hypot(x-u,y-v)*1.5)),r=max(0,floor(width/2))
  for(let i=0;i<=dist;i++)for(let j=-r;j<=r;j++)for(let k=-r;k<=r;k++)pixel(x+j+(u-x)*i/dist,y+k+(v-y)*i/dist,c,a)
}
const gold=ink(0xffca7e)
function flare(x,y,w,c,a){
  for(let j=-w*4;j<w*4;j++)for(let i=-w*4;i<w*4;i++)pixel(x+i,y+j,c,a*exp(-(i*i+j*j)/w/w))
}
function birds(items,clr){
  for(const [x,y,w,angle] of items){
    for(let i=-w*W;i<=w*W;i+=.35){
      const t=i/(w*W)
      const dy=-w*W*(.32*sin(abs(t)*2.6)+angle*t)
      for(let j=0;j<1+w*W*.14*(1-abs(t));j++)pixel(x*W+i,y*H+dy+j,clr,.77)
    }
  }
}
function sky(coast){
  const colors=ramp(coast ? [[0,0x1a2851],[.28,0x45558f],[.465,0x908cc6],[.567,0xf3a4a7],[.62,0xffc489],[.658,0xf9e1b9]] :
    [[0,0x123e54],[.246,0x326d83],[.42,0x7eb0af],[.54,0xffddab],[.623,0xffb46b]])
  const sx=coast?.265:.685,sy=coast?.601:.539
  for(let j=0;j<H*(coast?.67:1);j++){
    const y=j/H
    for(let i=0;i<W;i++){
      const x=i/W,d=hypot(x-sx,2*(y-sy)), f=fb(x*1.9,y*5,6)
      let color=add(colors(y),20*(f-.46))
      color=mix(color,gold,.25*exp(-d*4))
      const v=2*y-.052*f
      // Two scales of cirrus against a quiet central reading area.
      const streak=fb(3*x,48*v-4*x,7)
      const cloud=fb(x*3+f,8*v+1.6*f,8,.58)
      const weight=clamp(.45+1.5*abs(.52-x)-1.1*exp(-((y-.32)**2)*52))
      if(coast){
        const m=clamp((cloud-.58)*6+streak*.43)*weight
        color=mix(color,mix(ink(0xa4a8da),ink(0xffc4ad),clamp((y-.315)*7)),.52*m)
        color=mix(color,ink(0xffc797),clamp((streak-.58)*4)*clamp((y-.4)*8)*.54)
        color=mix(color,ink(0x70649a),clamp((cloud-.696)*6)*weight*.62)
      }else color=mix(color,ink(0xffeccf),clamp((cloud-.53)*4+streak*.2)*.71*weight)
      color=mix(color,ink(0xffeda6),.97*exp(-d*12))
      color=mix(color,ink(0xfffdd8),clamp((.0435-d)*W))
      pixel(i,j,color)
    }
  }
  for(let k=0;k<(coast?250:6);k++){
    const x=rand()*W,y=(rand()**1.4)*.42*H
    flare(x,y,(.27+rand()**4)*W/760,ink(0xffedcd),.84*rand())
  }
}
function tower(x,y,h){
  const main=ink(0x302846),wall=ink(0xffc395),hot=ink(0xfff1b7)
  for(let j=0;j<h;j++){
    const t=j/h
    const half=h*(t<.118?t*1.15:t<.26?.095:t<.294?.145:.074+t*.037)
    for(let i=-half;i<=half;i++){
      const light=clamp(.45-.65*i/half)
      let c=t<.294?main:mix(main,wall,light*.68)
      if(t>.146&&t<.242&&abs(i)<half*.84)c=hot
      if((t>.398&&t<.49)||(t>.67&&t<.76))c=mix(main,ink(0xe45040),light)
      if(t>.546&&t<.605&&abs(i)<h*.016)c=main
      pixel(x+i,y-h+j,c)
    }
  }
  stroke(x,y-h*1.06,x,y-h,h*.014,main)
  for(let i=-3;i<=3;i++)stroke(x+i*h*.044,y-.77*h,x+i*h*.044,y-.7*h,.6,main)
  stroke(x-.14*h,y-.77*h,x+.14*h,y-.77*h,.9,main)
  flare(x,y-.803*h,h*.17,ink(0xffac53),.74)
  flare(x,y-.803*h,h*.055,hot,1)
}
function coast(){
  sky(true)
  const horizon=.66
  for(let k=0;k<5;k++){
    for(let i=0;i<W;i++){
      const x=i/W
      const t=.616+k*.012-.085*(x-.45)**2+.05*(fb(x*3,k*44.3,9)-.4)+.014*sin(15*x+3*k)
      for(let j=Math.round(t*H);j<=H*horizon;j++){
        const y=j/H
        let shade=mix(ink(0xe9968b),ink(0x433765),k*.22)
        shade=mix(shade,ink(0xffdc9c),.86*exp(-abs(x-.265)*6)*(1-k*.18))
        pixel(i,j,add(shade,310*(y-t)))
      }
    }
  }
  birds([[.404,.589,.012,.18],[.458,.587,.009,-.05],[.435,.574,.008,.25],[.37,.583,.007,-.2]],ink(0x533955))
  // A chain of rocks carrying a beacon on the right.
  for(let i=0;i<W;i++){
    const x=i/W
    const t=.69-.044*exp(-(((x-.8)*6)**2))-.018*x*x-.047*exp(-(((x-1)*12)**2))+.036*(fb(12*x,44,7,.63)-.5)
    for(let j=floor(t*H);j<=H*horizon;j++){
      const d=j/H-t
      const c=mix(ink(0x211f41),ink(0x814c66),exp(-d*80)*clamp(2*fb(x*62-d*36,j/H*29)-.43))
      pixel(i,j,c)
    }
  }
  tower(.789*W,.644*H,.089*H)
  for(let j=Math.ceil(H*horizon);j<H;j++){
    const y=j/H,D=y-horizon
    for(let i=0;i<W;i++){
      const x=i/W,depth=1/(.047+D),wind=noise(x*depth*1.9,depth*41)
      const n=fb(x*depth*2.9,depth*23,5),wave=(.26*n+.15*wind-.182)*(1-exp(-D*26))
      const ref=get(i+W*wave*.3,H*(horizon-.59*D-wave))
      const light=exp(-abs(x-.265+wave)*7)
      const sky=mix(ink(0x7867a0),ink(0xffb696),light*.75)
      let c=mix(sky,ref,.56)
      c=mix(c,ink(0x101e40),clamp(D*2.95+.41*(.56-wind)))
      c=mix(c,ink(0xffb366),clamp(pow(light,2)*(.3+1.42*wind+2*n-1.37))*(1-D*2))
      if(abs(x-.265)<.036+.3*D&&n+wind>1.29+abs(x-.265)*2.9+D*.6)c=mix(c,ink(0xffefac),1-D*1.8)
      pixel(i,j,c)
    }
  }
}

function pine(x,y,h,c){
  stroke(x,y-h,x,y,max(.5,h*.008),c)
  for(let t=.01;t<.86;t+=.006+rand()*.016){
    const w=h*(.003+t*.184)*(.39+rand()*.95)
    for(const sign of [-1,1]){
      const yy=y-h+h*t,dx=sign*w*(.7+.38*rand()),dy=w*(.23+rand()*.64)
      stroke(x,yy,x+dx,yy+dy,max(.45,.006*h),c)
      for(let j=1;j<12;j++){
        const u=j/12
        stroke(x+dx*u,yy+dy*u,x+dx*(u+.12),yy+dy*u+.15*w-w*.48*rand(),h*.008,c)
      }
    }
  }
}
function forest(){
  sky(false)
  flare(.657*W,.51*H,.1*W,ink(0xfff3b9),.62)
  const distant=ink(0x446e78), near=ink(0x092d30)
  for(let k=0;k<9;k++){
    const peaks=[],valley=k<4?.45:.11
    const hue=mix(distant,near,k/9)
    for(let i=0;i<W;i++){
      const x=i/W
      const h=.494+k*.047+sin(x*4.1+k*4.33)*(.035+k*.004)-.2*(x-.47)**2
        +(.166*fb(x*2+k*17,52.67*k,10,.53)-.081)*(.94-k*.05)
      peaks.push(h)
      const edge=peaks[max(0,i-2)]
      for(let j=floor(h*H);j<min((h+.32)*H,H);j++){
        const y=j/H, f=fb(x*5.1,(y+.12*k)*34,5), v=y-h
        const light=clamp((valley-.245)+(edge-h)*W*.15+(.6-f)*1.28)
        const mist=clamp((v*6.4+(f-.44)*1.76-.13))
        let c=add(hue,(light-.35)*20)
        c=mix(c,ink(0xffdb93),max(0,.9-k*.17)*(.34+exp(-abs(x-.685)*3.4))*.86)
        c=mix(c,ink(0xecf9e7),(.16+mist)*(.76-.082*k))
        pixel(i,j,c)
      }
    }
    if(k>=4){
      const density=1400-k*134
      for(let j=0;j<density;j++){
        const i=floor(W*rand())
        const h=H*(.003+.0021*(k-4)**2)*(.55+.75*rand())
        const y=peaks[i]*H+h*.51*rand()
        pine(i,y,h,mix(get(i,y+3),hue,.52+.38*rand()))
      }
    }
  }
  for(const [x,h] of [[.18,.31],[.26,.24],[.14,.19],[.94,.326],[.77,.23],[.02,.372],[.094,.387]])pine(W*x,H*1.026,H*h,ink(0x112e32))
  birds([[.276,.477,.017,-.3],[.353,.462,.012,.1],[.38,.48,.009,-.09]],ink(0x234451))
}
for(const [name,fn] of Object.entries({coast,forest})){
  if(process.argv.some(s=>['coast','forest'].includes(s))&&!process.argv.includes(name)) continue
  seed=39751
  fn()
  for(let k=0;k<map.length;k+=3){
    const grain=(rand()+rand()-1)*7
    for(let c=k;c<k+3;c++) map[c]+=grain
  }
  const file=resolve(out,name+(draft?'.png':'.webp'))
  execFileSync('magick',['-size',W+'x'+H,'-depth','8','rgb:-','-quality','92',file],{input:map,windowsHide:true})
  console.log(file)
}
