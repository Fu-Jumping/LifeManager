import { useEffect, useRef } from 'react'
import type { Sound } from './study'

// Two non-musical noise textures. There is no audio download, microphone or model.
function atmosphere(context:AudioContext, sound:Sound) {
  const master = context.createGain()
  master.gain.value = 0
  master.connect(context.destination)
  const source = context.createBufferSource()
  const buffer = context.createBuffer(2,context.sampleRate*7,context.sampleRate)
  for(let i=0;i<buffer.numberOfChannels;i++) {
    const data = buffer.getChannelData(i)
    for(let n=0;n<data.length;n++) data[n] = Math.random()*2-1
  }
  source.buffer = buffer
  source.loop = true
  function layer(frequency:number, volume:number, rate:number) {
    const filter=context.createBiquadFilter()
    filter.type='lowpass'
    filter.frequency.value=frequency
    filter.Q.value=-4
    const amount=context.createGain()
    amount.gain.value=volume
    const mod=context.createOscillator()
    const depth=context.createGain()
    // Slow swells control amplitude only.
    mod.frequency.value=rate
    depth.gain.value=volume*(sound==='海浪' ? .74 : .095)
    mod.connect(depth).connect(amount.gain)
    source.connect(filter).connect(amount).connect(master)
    mod.start()
  }
  if (sound==='细雨') { layer(3700,.37,.29); layer(950,.56,.16) }
  else { layer(430,.9,.103); layer(1660,.27,.143) }
  source.start()
  return master
}
export function useAmbience(sound:Sound, level:number, audible:boolean, failed:()=>void) {
  const output=useRef<GainNode|null>(null)
  const onError=useRef(failed)
  useEffect(()=>{ onError.current=failed },[failed])
  useEffect(()=>{
    if(!audible || sound==='静音') return
    let ctx:AudioContext | undefined
    let live=true
    try {
      ctx = new AudioContext()
      output.current=atmosphere(ctx,sound)
      void ctx.resume().catch(()=>{if(live) onError.current()})
    } catch { onError.current() }
    return ()=>{
      live=false
      const gain=output.current?.gain
      const context=ctx
      output.current=null
      if(context && context.state!=='closed') {
        gain?.setTargetAtTime(0,context.currentTime,.02)
        window.setTimeout(()=>void context.close(),130)
      }
    }
  },[sound,audible])
  useEffect(()=>{
    const node=output.current
    if(node) node.gain.setTargetAtTime(level/100,node.context.currentTime,.055)
  },[level,sound,audible])
}
