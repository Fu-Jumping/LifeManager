/** @jsxImportSource react */
import { useState } from 'react'
import { AI_PROVIDER_PRESETS, getAIProviderPreset, isPlaceholderProviderBaseUrl, type AIProviderPresetEntry } from '@desktop-core/shared/ai/providerPresets'
import { Icon, Tool, type IconName } from '../ui'
import { useStudy } from './study'

const icons={'模型接入':'link','与电脑同步':'sync','导出备份':'download'} as const satisfies Record<string,IconName>
export type Connection=keyof typeof icons

export function ConnectionLink({name,value,open}:{name:Connection;value?:string;open:(next:Connection)=>void}) {
  return <button className="connect-link" aria-label={name} onClick={()=>open(name)}>
    <Icon name={icons[name]} size={24}/><b>{name}</b><small>{value}</small><Icon name="chevron-right" size={18}/>
  </button>
}

function validAddress(value:string) {
  try {
    const url=new URL(value)
    return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password&&!url.search&&!url.hash
  } catch { return false }
}
function presetModel(provider:AIProviderPresetEntry) {
  const model=provider.modelPlaceholder??''
  return model.startsWith('输入')?'':model
}
function providerName(provider:AIProviderPresetEntry) {
  if(provider.id==='custom-openai-compatible')return '自定义兼容接口'
  if(provider.id==='gemini-openai')return 'Gemini'
  return provider.label
}

export function ModelAccess({done}:{done:()=>void}) {
  const {prefs,save,keyConfigured,configureKey}=useStudy()!
  const {ai}=prefs
  const [provider,choose]=useState(()=>getAIProviderPreset(ai.providerPreset)??AI_PROVIDER_PRESETS[0])
  const [address,setAddress]=useState(ai.baseUrl??'')
  const [model,setModel]=useState(ai.model??presetModel(provider))
  const [key,type]=useState('')
  const [visible,reveal]=useState(false)
  const [clearing,confirm]=useState(false)
  const [tested,test]=useState(false)
  const [listing,list]=useState(false)
  const endpoint=address.trim()
  const stored=keyConfigured&&provider.id===ai.providerPreset&&endpoint===ai.baseUrl
  const validUrl=validAddress(endpoint)&&!isPlaceholderProviderBaseUrl(provider.id,endpoint)
  const allowed=validUrl&&(!!key.trim()||stored)&&!!model.trim()
  function resetSecret() {
    type('');reveal(false);confirm(false);test(false);list(false)
  }
  function select(next:AIProviderPresetEntry) {
    resetSecret();choose(next)
    setAddress(next.defaultBaseUrlIsPlaceholder?'':next.defaultBaseUrl??'')
    setModel(presetModel(next))
  }
  return <div className="connect-form">
    <div className="local-mode">本地模拟 · 不发送或保存密钥</div>
    <label>服务商<span className="provider-select">
      {provider.logoSrc&&<img src={provider.logoSrc} alt=""/>}
      <select aria-label="服务商" value={provider.id} onChange={e=>select(AI_PROVIDER_PRESETS[e.target.selectedIndex])}>
        {AI_PROVIDER_PRESETS.map(p=><option key={p.id} value={p.id}>{providerName(p)}</option>)}
      </select><Icon name="chevron-down" size={19}/>
    </span></label>
    <label>接口地址<input type="url" aria-label="接口地址" value={address} autoCapitalize="none" spellCheck={false} autoComplete="off"
      onChange={e=>{resetSecret();setAddress(e.target.value)}}/></label>
    {provider.regionalBaseUrls&&<div className="regional-options">{provider.regionalBaseUrls.map(item=><button key={item.id} aria-pressed={endpoint===item.baseUrl}
      onClick={()=>{if(endpoint!==item.baseUrl){resetSecret();setAddress(item.baseUrl)}}}>{item.label}</button>)}</div>}
    {address&&!validUrl&&<small role="alert">请填写有效的接口地址</small>}
    <div className="model-row"><label>模型名称<input value={model} autoCapitalize="none" spellCheck={false} onChange={e=>{setModel(e.target.value);test(false)}}/></label>
      {presetModel(provider)&&<button aria-expanded={listing} onClick={()=>list(!listing)}><Icon name="chevron-down" size={17}/>预设</button>}
    </div>
    {listing&&<button className="preset-model" onClick={()=>{setModel(presetModel(provider));list(false);test(false)}}>{presetModel(provider)}<Icon name="check" size={18}/></button>}
    <div className="key-group"><div>API Key{stored&&<button onClick={()=>confirm(true)}>清除密钥</button>}</div>
      <div className="key-entry">
        <input aria-label="API Key" type={visible?'text':'password'} autoComplete="off" autoCapitalize="none" spellCheck={false}
          value={key} onChange={e=>{type(e.target.value);test(false)}}/>
        <Tool icon={visible?'eye-off':'eye'} label={visible?'隐藏密钥':'显示密钥'} onClick={()=>reveal(!visible)}/>
      </div>
      {stored&&!key&&<small>本次预览已配置密钥</small>}
      {clearing&&<div className="time-actions"><button onClick={()=>confirm(false)}>取消</button><button className="primary" onClick={()=>{resetSecret();configureKey(false)}}>确认清除</button></div>}
    </div>
    {tested&&<p role="status">格式检查通过 · 未联网</p>}
    <div className="time-actions"><button disabled={!allowed} onClick={()=>test(true)}><Icon name="link" size={19}/>测试连接</button>
      <button className="primary" disabled={!allowed} onClick={()=>{
        save({...prefs,ai:{...ai,providerPreset:provider.id,baseUrl:endpoint,model:model.trim()}})
        configureKey(true);resetSecret();done()
      }}><Icon name="check"/>保存配置</button></div>
  </div>
}

export function SyncWithPC() {
  const {sync,syncResult:result,setSyncResult}=useStudy()!
  const [host,address]=useState('')
  const [code,enter]=useState('')
  const [qr,scan]=useState(false)
  const [busy,wait]=useState(false)
  const [error,report]=useState('')
  const valid=validAddress(host.trim())&&code.length===6
  async function connect() {
    wait(true);report('')
    try {
      const response=await (result?sync.syncNow():qr?sync.pairWithQrPayload('demo'):sync.pairWithCode(host.trim(),code))
      if(response.ok){setSyncResult(response);address('');enter('')}
      else report(response.message)
    } finally {wait(false)}
  }
  return <div className="connect-form">
    <div className="local-mode">本地模拟 · {result?'演示电脑':'同一 Wi-Fi'}</div>
    {result?<>
      <div className="connection-summary"><Icon name="sync" size={40}/><b>青竹桌面端</b><small>模拟同步 · {result.at.slice(11,16)}</small></div>
      <div className="transfer-counts"><span><b>{result.pulledCount}</b>接收记录</span><span><b>{result.pushedCount}</b>发送记录</span><span><b>{result.notesSynced}</b>同步笔记</span></div>
      <button disabled={busy} className="primary" onClick={connect}><Icon name="sync"/>立即同步</button>
    </>:<>
      <div className="segment">{['配对码','扫码配对'].map((name,index)=><button key={name} aria-pressed={qr===!!index} onClick={()=>scan(!!index)}>{name}</button>)}</div>
      {qr?<>
        <div className="connection-summary"><svg viewBox="0 0 64 64" width="76" height="76" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true">
          <path d="M6 21V12Q6 6 12 6H21M43 6H52Q58 6 58 12V21M58 43V52Q58 58 52 58H43M21 58H12Q6 58 6 52V43M6 32H58"/>
          <path d="M16 16H26V24H16ZM38 16H48V24H38ZM16 40H26V48H16ZM38 40H46V48M38 48H39"/>
        </svg><b>电脑端配对二维码</b></div>
        <button className="primary" disabled={busy} onClick={connect}>模拟扫码配对</button>
      </>:<>
        <label>电脑地址<input type="url" value={host} autoCorrect="off" autoCapitalize="none" autoComplete="off" onChange={e=>address(e.target.value)}/></label>
        {host&&!validAddress(host.trim())&&<small role="alert">请填写含 http:// 或 https:// 的电脑地址</small>}
        <label>6 位配对码<input className="pair-code" inputMode="numeric" maxLength={6} value={code} autoComplete="off" onChange={e=>enter(e.target.value.replace(/[^0-9]/g,''))}/></label>
        <button className="primary" disabled={busy||!valid} onClick={connect}><Icon name="sync"/>配对并同步</button>
      </>}
    </>}
    {error&&<p role="alert">{error}</p>}
  </div>
}

export function Backup() {
  const {sync,setBackup,backup}=useStudy()!
  const [preview,show]=useState(false)
  const [error,report]=useState('')
  async function prepare() {
    const result=await sync.exportBackupZip()
    if(result.ok&&result.secretsExcluded){setBackup(result);show(true)}
    else report('无法预览备份包')
  }
  return <div className="connect-form">
    <div className="local-mode">本地模拟 · 不写入文件</div>
    <div className="connection-summary"><Icon name="database" size={42}/>
      <b>{preview?backup?.fileName:'青竹离线备份包'}</b>
      <small>{preview?'备份预览':'ZIP'} · 不含 API 密钥</small>
    </div>
    {preview?<button className="primary" onClick={()=>show(false)}><Icon name="check"/>完成</button>:
      <button className="primary" onClick={prepare}><Icon name="download"/>确认导出</button>}
    {error&&<p role="alert">{error}</p>}
  </div>
}
