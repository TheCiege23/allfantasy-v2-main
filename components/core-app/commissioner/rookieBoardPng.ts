import { boardHighlights, reviewMetrics, reviewSummary, signed, direction, type SleeperBoard, type TeamRow } from '@/lib/rookie-order/sleeperBoard'

function loadLogo(url: string | null) {
  if (!url) return Promise.resolve(null)
  return new Promise<HTMLImageElement | null>(resolve => {
    const image = new Image()
    const timer = setTimeout(() => resolve(null), 12000)
    image.crossOrigin = 'anonymous'
    image.referrerPolicy = 'no-referrer'
    image.onload = () => { clearTimeout(timer); resolve(image) }
    image.onerror = () => { clearTimeout(timer); resolve(null) }
    image.src = url
  })
}

async function logoFor(url:string|null) {
  const first = await loadLogo(url)
  if (first || !url) return first
  const retry = new URL(url)
  retry.searchParams.set('retry', '1')
  return loadLogo(retry.href)
}

const mint='#64e6ff', gold='#ffca73', blue='#a3d7ff', white='#f4f9fc', muted='#adc2d8', red='#ff8994'
const ink='#06111e', panel='#0b2034'

// Fixed export dimensions keep the full board readable even from a collapsed mobile view.
export async function rookieBoardPng(board:SleeperBoard, team?:TeamRow) {
  const {season,rows}=board
  const selected = team ? [team] : rows
  const [leagueLogo, logos] = await Promise.all([
    logoFor(board.logo), Promise.all(selected.map(r=>logoFor(r.image))),
    ...['400 64px Anton', '400 46px "Sedgwick Ave Display"', ...[400,600,700,800,900].map(w=>w+' 20px Archivo')].map(
      f=>document.fonts.load(f).catch(()=>null)),
  ])
  const canvas=document.createElement('canvas')
  const groups=[false,true].map(play=>rows.filter(r=>r.playoff===play)).filter(g=>g.length)
  const summary=team ? reviewSummary(team) : ''
  const held=team?.held?.join(', ') || (team?.held?'None':'Unavailable')
  const height=team ? 1150 : 420+groups.length*40+rows.length*84+90
  canvas.width=2000
  canvas.height=height*2
  const context=canvas.getContext('2d')
  if (!context) throw new Error('Canvas unavailable')
  const c=context
  c.scale(2,2)
  function rect(x:number,y:number,w:number,h:number,color:string|CanvasGradient,r=0){
    c.fillStyle=color
    c.beginPath()
    c.roundRect(x,y,w,h,r)
    c.fill()
  }
  function label(value:string,x:number,y:number,size:number,color=white,weight=600,
    align:CanvasTextAlign='left',width=940,family='Archivo, system-ui, sans-serif'){
    c.fillStyle=color
    c.textAlign=align
    c.font=weight+' '+size+'px '+family
    c.fillText(value,x,y,width)
  }
  function avatar(row:TeamRow,logo:HTMLImageElement|null,x:number,y:number,r:number) {
    c.save()
    c.beginPath()
    c.arc(x,y,r,0,2*Math.PI)
    c.clip()
    rect(x-r,y-r,r*2,r*2,'#304766')
    if(logo){
      const side=Math.min(logo.naturalWidth,logo.naturalHeight)
      c.drawImage(logo,(logo.naturalWidth-side)/2,(logo.naturalHeight-side)/2,side,side,x-r,y-r,r*2,r*2)
    } else label(Array.from(row.name)[0] || '?',x,y+r*0.33,r,white,700,'center')
    c.restore()
  }
  function paragraph(value:string,y:number,width:number,size:number){
    c.font='500 '+size+'px Archivo,system-ui,sans-serif'
    let line=''
    for(const word of value.split(' ')){
      if(line && c.measureText(line+' '+word).width>width){
        label(line,48,y,size,muted,500,'left',width)
        y+=size+9
        line=''
      }
      line+=(line?' ':'')+word
    }
    label(line,48,y,size,muted,500,'left',width)
  }
  rect(0,0,1000,height,ink)
  const gradient=c.createRadialGradient(815,110,0,815,110,550)
  gradient.addColorStop(0,'#0c3953')
  gradient.addColorStop(1,ink)
  rect(0,0,1000,216,gradient)
  if(leagueLogo){
    c.save()
    const side=Math.min(leagueLogo.naturalWidth,leagueLogo.naturalHeight)
    c.beginPath()
    c.arc(865,108,91,0,2*Math.PI)
    c.strokeStyle='#64e6ff22'
    c.lineWidth=14
    c.stroke()
    c.clip()
    c.drawImage(leagueLogo,(leagueLogo.naturalWidth-side)/2,(leagueLogo.naturalHeight-side)/2,side,side,774,17,182,182)
    c.restore()
  }else label(String(season+1),865,137,76,mint,900,'center',206)
  label('AllFantasy',32,42,24,white,900)
  label('/    COMMISH HUB',178,41,15,muted,700)
  label(board.leagueName.toUpperCase(),31,124,68,white,400,'left',694,'Anton, Impact, Archivo, sans-serif')
  c.save()
  c.translate(34,196)
  c.rotate(-4*Math.PI/180)
  c.transform(1,0,-0.052,1,0,0)
  c.shadowColor='#0b4263'
  c.shadowOffsetY=8
  label((season+1)+(team?' Team Report Card':' Rookie Draft Order'),0,0,46,mint,400,'left',668,'"Sedgwick Ave Display", Archivo, sans-serif')
  c.restore()
  if(team){
    rect(28,242,944,154,panel,18)
    avatar(team,logos[0],112,319,56)
    label(team.name,195,306,36,white,800,'left',546)
    label(team.current.record+'   /   '+team.detail,195,351,23,muted,600,'left',546)
    label(team.pick,871,312,52,team.pending?gold:mint,800,'center',160)
    label(team.pending?'PROJECTED':'CONFIRMED',871,346,16,muted,700,'center')
    paragraph(summary,442,898,22)
    const heads=['SEASON',String(season-1),String(season),'CHANGE']
    const xs=[48,520,715,950]
    heads.forEach((v,i)=>label(v,xs[i],568,19,blue,700,i?'right':'left'))
    reviewMetrics(team).forEach((line,i)=>{
      const y=590+i*57
      if(i%2===0) rect(30,y,940,57,panel,8)
      line.forEach((v,j)=>label(v,xs[j],y+37,23,j===2?white:j===3?blue:muted,j===2?750:550,j?'right':'left',j?184:300))
    })
    label((season+1)+' FIRST-ROUND PICKS HELD',48,977,19,mint,700)
    paragraph(held,1018,900,24)
    label('* Projected slot   •   Rank 1 = lowest Max PF   •   Efficiency = points scored ÷ Max PF',48,1110,17,muted)
  }else{
    boardHighlights(rows).forEach((a,i)=>{
      const x=25+i*321
      const color=[mint,blue,gold][i]
      rect(x,235,308,119,panel,14)
      label(a.label.toUpperCase(),x+18,263,14,color,700,'left',271)
      label(a.value,x+18,307,39,color,800,'left',190)
      label(a.name,x+18,335,16,white,650,'left',270)
      c.save()
      c.translate(x+248,273)
      c.scale(1.42,1.42)
      c.strokeStyle=color
      c.lineWidth=1.7
      c.globalAlpha=0.76
      c.stroke(new Path2D(['M3 24L12 14L18 19L29 6M19 6H29V16','M15 17L29 3M23 5V9H27','M2 10L16 3L30 10L16 17Z M2 16L16 23L30 16M2 22L16 29L30 22'][i]))
      if(i===1) for(const r of [6,12]){c.beginPath();c.arc(15,17,r,0,Math.PI*2);c.stroke()}
      c.restore()
    })
    label('PICK',28,400,13,muted,750)
    label('ORIGINAL TEAM / PICK OWNER',108,400,13,muted,750)
    const xs=[603,725,845,974]
    ;[(season-1)+' MAX PF',season+' MAX PF','CHANGE','DRAFT MOVE'].forEach((v,i)=>label(v,xs[i],400,13,muted,750,'right'))
    const max=Math.ceil(Math.max(1,...rows.flatMap(r=>[r.current.max,r.previous?.max ?? 0]))/500)*500
    let y=420
    for(const group of groups){
      const count=group.filter(r=>r.pending).length
      const accent=count?gold:mint
      rect(0,y,1000,40,count?'#2d2730':'#103145')
      const title=count===0?'CONFIRMED   /   '+group.length+' PICKS':count===group.length?'PROJECTED   /   '+count+' PICKS':(group.length-count)+' CONFIRMED   /   '+count+' PROJECTED'
      label(title,28,y+26,15,accent,750)
      label(group[0].playoff ? board.playoffLabel : board.nonPlayoffLabel,974,y+26,14,accent,600,'right')
      y+=40
      for(const r of group){
        const i=rows.indexOf(r)
        if(i%2) rect(0,y,1000,84,'#0b2034')
        rect(0,y,1000,1,'#28445c')
        const medal=i<3&&!r.pending
        const fill=c.createLinearGradient(28,y+20,88,y+64)
        fill.addColorStop(0,['#ffdf87','#b3c4d9','#c4855c'][i]||white)
        fill.addColorStop(.5,['#fff0bd','#f5faff','#ffdbb6'][i]||white)
        fill.addColorStop(1,['#ecaf47','#91a8c1','#c68056'][i]||white)
        rect(28,y+21,62,42,medal?fill:r.pending?'#392f28':'#10394b',9)
        label(r.pick,59,y+50,22,medal?ink:r.pending?gold:mint,750,'center',56)
        avatar(r,logos[i],133,y+42,24)
        const top=y+(r.tradedTo?25:37)
        label(r.name,170,top,18,white,730,'left',313)
        label(r.current.record+'  ·  '+r.detail+(count && count!==group.length && r.pending?' · Projected':''),170,top+22,14,muted,500,'left',313)
        if(r.tradedTo) label('↳ Traded to '+r.tradedTo,170,top+43,14,blue,650,'left',313)
        ;[r.previous?.max,r.current.max].forEach((v,j)=>{
          label(v?.toFixed(2) ?? '—',xs[j],y+40,18,j?white:muted,j?750:500,'right')
          if(v!=null){
            rect(xs[j]-90,y+52,90,5,'#2b405e',3)
            rect(xs[j]-90,y+52,90*v/max,5,j?blue:'#8297b9',3)
          }
        })
        label(r.change==null?'—':signed(r.change),845,y+36,17,r.change!=null&&r.change<0?red:mint,700,'right')
        label('Rank '+(r.previous?.rank ?? '—')+' → '+r.current.rank,845,y+58,14,muted,500,'right')
        label(direction(r.movement),974,y+36,16,white,650,'right')
        if(r.oldPick)label('from '+r.oldPick,974,y+58,14,muted,500,'right')
        y+=84
      }
    }
    label('SLEEPER   /   '+(board.ownershipKnown?rows.filter(r=>r.tradedTo).length+' TRADED FIRST-ROUND PICKS':'PICK OWNERSHIP UNAVAILABLE'),28,y+35,15,muted,700)
    label(board.orderNotice || 'Rank 1 = lowest Max PF overall. Draft moves compare original slots. Projected picks can change.',28,y+63,15,muted,500)
  }
  return new Promise<Blob>((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('PNG unavailable')),'image/png'))
}
