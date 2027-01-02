import * as ort from 'onnxruntime-node'
import sharp from 'sharp'
import fs from 'node:fs'
sharp.concurrency(1)
const root='./models/PaddleOCR/'
const opts={intraOpNumThreads:2,interOpNumThreads:1,enableCpuMemArena:false}
async function predict(session,pixels,w,h,det){
 const n=w*h,a=new Float32Array(3*n)
 const mean=det?[.485,.456,.406]:[.5,.5,.5],std=det?[.229,.224,.225]:[.5,.5,.5]
 for(let c=0;c<3;c++)for(let i=0;i<n;i++)a[c*n+i]=(pixels[3*i+2-c]/255-mean[c])/std[c]
 return (await session.run({[session.inputNames[0]]:new ort.Tensor('float32',a,[1,3,h,w])}))[session.outputNames[0]]
}
export async function ocr(buf){
 const image=sharp(buf,{limitInputPixels:16000000}).rotate().flatten({background:'#fff'}).toColourspace('srgb')
 if(!['jpeg','png','webp'].includes((await image.metadata()).format))throw Error('Choose a PNG, JPEG or WebP screenshot.')
 const {data,info}=await image.resize({width:1536,height:1536,fit:'inside',withoutEnlargement:true}).raw().toBuffer({resolveWithObject:true})
 const raw={width:info.width,height:info.height,channels:3}
 const scale=Math.min(1280/Math.max(info.width,info.height),2)
 const w=32*Math.max(1,Math.round(info.width*scale/32)),h=32*Math.max(1,Math.round(info.height*scale/32))
 const det=await ort.InferenceSession.create(root+'pp-ocrv5_mobile_det.onnx',opts)
 const map=await predict(det,await sharp(data,{raw}).resize(w,h,{fit:'fill'}).raw().toBuffer(),w,h,true)
 const [H,W]=map.dims.slice(-2),p=map.data,boxes=[]
 for(let k=0;k<p.length;k++){
  if(!(p[k]>.3))continue
  let l=W,r=0,t=H,b=0,count=0,sum=0
  const stack=[k]
  while(stack.length){
   const j=stack.pop()
   if(!(p[j]>.3))continue
   sum+=p[j];p[j]=0;count++
   const x=j%W,y=Math.floor(j/W)
   l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y)
   if(x)stack.push(j-1);if(x<W-1)stack.push(j+1)
   if(y)stack.push(j-W);if(y<H-1)stack.push(j+W)
  }
  if(count<12||sum/count<.48||r-l<3||b-t<2)continue
  const pad=Math.max(3,Math.min((b-t)*.9,(r-l)*.55))
  const left=Math.max(0,Math.floor((l-pad)*raw.width/W)),top=Math.max(0,Math.floor((t-pad)*raw.height/H))
  const width=Math.min(raw.width,Math.ceil((r+1+pad)*raw.width/W))-left,height=Math.min(raw.height,Math.ceil((b+1+pad)*raw.height/H))-top
  boxes.push({left,top,width,height})
 }
 await det.release()
 const rec=await ort.InferenceSession.create(root+'pp-ocrv5_mobile_rec.onnx',opts)
 const dict=['',...fs.readFileSync(root+'ppocrv5_dict.txt','utf8').trimEnd().split(/\r?\n/),' ']
 const lines=[]
 for(const box of boxes.slice(0,100)){
  const width=Math.max(16,Math.min(1280,Math.round(box.width*48/box.height)))
  const pix=await sharp(data,{raw}).extract(box).resize(width,48,{fit:'fill'}).raw().toBuffer()
  const out=await predict(rec,pix,width,48,false),n=out.dims.at(-1)
  let text='',prev=-1,score=0,count=0
  for(let i=0;i<out.data.length;i+=n){
   let idx=0
   for(let j=1;j<n;j++)if(out.data[i+j]>out.data[i+idx])idx=j
   if(idx&&idx!==prev){text+=dict[idx]||'';score+=out.data[i+idx];count++}
   prev=idx
  }
  if(text.trim()&&score/count>.4)lines.push({...box,text:text.trim(),confidence:+(score/count).toFixed(3)})
 }
 lines.sort((a,b)=>Math.abs(a.top-b.top)<Math.min(a.height,b.height)*.4?a.left-b.left:a.top-b.top)
 return {text:lines.map(l=>l.text).join('\n'),lines,truncated:boxes.length>100}
}

