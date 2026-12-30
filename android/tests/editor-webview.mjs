import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {strict as assert} from 'node:assert'
// From the repository root, open about:blank in WebView Shell on a disposable
// LotsNotesAPI35 emulator, then run ANDROID_SERIAL=emulator-5554 node android/tests/editor-webview.mjs.
// No APK installation, account or library connection.
const serial = process.env.ANDROID_SERIAL || ''
assert.match(serial, /^emulator-\d+$/, 'Select a disposable emulator with ANDROID_SERIAL')
const adb=(...a)=>execFileSync((process.env.ANDROID_HOME || process.env.HOME+'/Library/Android/sdk')+'/platform-tools/adb',['-s',serial,...a],{encoding:'utf8',timeout:12000}).trim()
assert.match(adb('emu','avd','name'),/^LotsNotesAPI35\b/)
const pid=adb('shell','pidof','org.chromium.webview_shell')
assert.match(pid,/^\d+$/)
const port=adb('forward','tcp:0','localabstract:webview_devtools_remote_'+pid)
let socket,seq=0
async function js(expression) {
 return new Promise((resolve,reject)=>{
  const id=++seq
  const timer=setTimeout(()=>reject(Error('timeout')),90000)
  socket.onmessage=e=>{
   const m=JSON.parse(e.data)
   if(id!==m.id)return
   clearTimeout(timer)
   if(m.result?.exceptionDetails)reject(Error(m.result.exceptionDetails.exception?.description||m.result.exceptionDetails.text))
   else if(m.error)reject(Error(m.error.message))
   else resolve(m.result.result?.value)
  }
  socket.send(JSON.stringify({id,method:'Runtime.evaluate',params:{expression,returnByValue:true,userGesture:true,awaitPromise:true}}))
 })
}
try{
 const pages=await(await fetch('http://127.0.0.1:'+port+'/json')).json()
 const target=pages.find(p=>p.url==='about:blank')
 assert.ok(target && pages.length===1, 'Start a fresh WebView Shell at about:blank')
 socket=new WebSocket(target.webSocketDebuggerUrl)
 await new Promise((ok,err)=>{socket.onopen=ok;socket.onerror=err})
 assert.ok(await js("!document.body.childNodes.length && !window.LotsEditor"), 'Restart the test shell to get a blank page')
 console.log(await js('navigator.userAgent'))
 const code=readFileSync('ios/Tests/EditorWebKitChecks.js','utf8')
 const files=code.split('const files = [')[1].split('];')[0].match(/'[^']+'/g).map(f=>f.slice(1,-1))
 const css=['app/editor.css','app/find-replace.css','app/attachments.css','app/table-editor.css','ios/LotsOfNotes/Editor/PhoneWriter.css'].map(f=>readFileSync(f,'utf8')).join('\n')
 await js(`document.head.innerHTML='<meta name="viewport" content="width=device-width,initial-scale=1"><style></style>';document.querySelector('style').textContent=${JSON.stringify(css)};document.body.innerHTML='<main id="lots-app"></main>';window.webkit={messageHandlers:{lotsWriter:{postMessage(){return Promise.resolve(null)}}}};true`)
 for(const f of [...files,'tests/checklist-return-browser.js']) await js(readFileSync(f,'utf8')+'\n;true')
 for(const name of ['EditorBehavior','SectionMarkdown','ChecklistReturnBrowser','TableEditBrowser','EditorUndo','LinkEditing','VisualWriter','CodeBlockBrowser']) {
  try{console.log(name,await js('run'+name+'Regression('+(name==='EditorUndo')+')')||'PASS')}
  catch(e){console.error(name,e.message.slice(0,300));process.exitCode=1}
 }
}finally{socket?.close();adb('forward','--remove','tcp:'+port)}
