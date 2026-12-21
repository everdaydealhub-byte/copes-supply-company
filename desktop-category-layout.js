(() => {
  "use strict";
  const grid = document.querySelector("#category-grid");
  const panel = document.querySelector("#appearance-settings");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) || location.protocol === "file:";
  const localControls = panel?.querySelector("[data-local-appearance-controls]");
  if (localControls && local) localControls.hidden = false;
  const preview = document.documentElement.hasAttribute("data-private-mobile-preview");
  const integrated = !!grid && document.documentElement.hasAttribute("data-mobile-storefront");
  if ((!local && !preview && !integrated) || (!grid && !panel)) return;
  const storageKey = "cope.storefront-appearance.v1";
  const defaults = {trowel:false, screed:false, motion:true};
  const requested = new URLSearchParams(location.search).get("appearance-preview");
  const desktopLayout = new URLSearchParams(location.search).get("screed-pass");
  const singlePass = desktopLayout === "single";
  const phoneScreed = preview && requested === "screed-phone";
  const request = phoneScreed ? "screed" : (local || preview) && requested ? requested : integrated ? "mobile-storefront" : null;
  let settings = {...defaults};
  try { settings = {...defaults, ...JSON.parse(localStorage.getItem(storageKey))}; } catch {}
  function save() {
    try { localStorage.setItem(storageKey, JSON.stringify(settings)); } catch {}
  }
  if (panel) {
    const controls = [...panel.querySelectorAll("[data-appearance]")];
    const status = panel.querySelector("[role=status]");
    const update = () => controls.forEach(input => { input.checked = settings[input.dataset.appearance] === true; });
    update();
    controls.forEach(input => input.addEventListener("change", () => {
      settings[input.dataset.appearance] = input.checked;
      save();
      status.textContent = "Preview settings saved in this browser.";
    }));
    panel.querySelector("[data-appearance-reset]").onclick = () => {
      settings = {...defaults};
      save();
      update();
      status.textContent = "Original category layout restored.";
    };
  }
  if (!grid || !["saved", "trowel", "screed", "mobile-storefront"].includes(request)) return;
  let storeTrowel = preview;
  let storeScreed = desktopLayout !== "original";
  const mobile = matchMedia("(max-width: 760px)");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const region = document.createElement("section");
  region.className = "appearance-lab";
  grid.before(region);
  let cleanup = () => {};
  let previous = "";
  const translate = (en, es) => document.documentElement.lang.startsWith("es") ? es : en;
  function element(tag, name, label) {
    const node = document.createElement(tag);
    node.className = name;
    if (label) node.textContent = label;
    return node;
  }
  const screedRest=330, screedTravel=506, screedTop=61, screedHeight=384;
  const screedPosition=progress=>screedRest+screedTravel*(1-Math.abs(progress));
  const twoPassDuration=10400;
  const stripSeam=313;
  function twoPassPose(time){
    const ease=(from,to)=>{
      const t=Math.max(0,Math.min(1,(time-from)/(to-from)));
      return t*t*(3-2*t);
    };
    const first=1-ease(2000,4250);
    const second=1-ease(7200,9500);
    const extension=ease(940,1710)*first+ease(5720,6840)*second;
    const lift=1-ease(1710,2000)+ease(4250,4670)-ease(6840,7200)+ease(9500,9820);
    const slew=-.22+.50*ease(4700,5580)-.28*ease(9820,twoPassDuration);
    return {
      head:screedRest+screedTravel*extension,
      jacks:ease(0,650), chassisLift:9*ease(650,940),lift,slew,
      strips:[time<2000?null:screedRest+screedTravel*first,time<7200?null:screedRest+screedTravel*second],
      vibration:Math.sin(time*.095)*.7*(Math.sin(first*Math.PI)+Math.sin(second*Math.PI))
    };
  }
  const screedCategoryPositions=[
    {x:50,y:54},{x:62,y:54},{x:74,y:54},{x:86,y:54},
    {x:56,y:77},{x:68,y:77},{x:80,y:77}
  ];
  const screedBladeIcons={
    "power trowel blades":"screed-trowel-blade.svg",
    "chop saw blades":"screed-chop-saw-blade.svg"
  };
  const screedShortLabels={
    "power trowel blades":["Trowel Blades","Aspas para allanadora"],
    "concrete finishing tools":["Finishing Tools","Herramientas de acabado"],
    "diamond blades & skid plates":["Blades & Plates","Discos y placas gu�a"],
    "joint protectors":["Joint Protectors","Protectores de juntas"],
    "equipment replacement parts":["Replacement Parts","Refacciones"],
    "jobsite tools & accessories":["Jobsite Tools","Herramientas de obra"],
    "chop saw blades":["Chop Saw Blades","Discos para tronzadora"]
  };
  let surfaceCache;
  function concreteSurfaces(){
    if(surfaceCache)return surfaceCache;
    const make=()=>Object.assign(document.createElement("canvas"),{width:1000,height:445});
    const rough=make(), finished=make();
    let seed=28721;
    const sample=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;};
    for(const [canvas,smooth] of [[rough,false],[finished,true]]){
      const context=canvas.getContext("2d");
      const gradient=context.createLinearGradient(0,218,0,445);
      gradient.addColorStop(0,smooth?"#a9aba2":"#676b65");
      gradient.addColorStop(.6,smooth?"#939990":"#555951");
      gradient.addColorStop(1,smooth?"#8b9186":"#4d524a");
      context.fillStyle=gradient;context.fillRect(0,210,1000,235);
      for(let i=0;i<440;i++){
        const x=sample()*1010,y=211+sample()*234,r=5+sample()*39;
        const haze=context.createRadialGradient(x,y,0,x,y,r);
        haze.addColorStop(0,i%2?(smooth?"#e0e1cf16":"#d5dac528"):(smooth?"#474e4319":"#2c322783"));
        haze.addColorStop(1,"#50554e00");context.fillStyle=haze;context.fillRect(x-r,y-r,r*2,r*2);
      }
      for(let i=0;i<(smooth?7200:5500);i++){
        const x=sample()*1000,y=216+sample()*234;
        const size=smooth?.35+sample()*1.15:.9+sample()**2*6;
        context.fillStyle=smooth?(i%2?"#d5d7cb32":"#434b4038"):["#2b342baf","#9a9e8d90","#6f7465bd","#bcc1ac62"][i%4];
        if(smooth){context.fillRect(x,y,size,.65);continue;}
        context.beginPath();context.moveTo(x,y);context.lineTo(x+size*.45,y-size*.35);context.lineTo(x+size,y-size*.07);context.lineTo(x+size*.77,y+size*.45);context.closePath();context.fill();
        if(i%4===0){context.fillStyle="#ecedd65c";context.fillRect(x+size*.3,y-size*.27,size*.29,.62);}
      }
      if(smooth)for(let i=0;i<38;i++){
        const y=226+i*5.4;
        context.strokeStyle=i%3?"#f5f1dd12":"#30382d13";
        context.beginPath();context.moveTo(0,y);context.bezierCurveTo(260,y-5,610,y+4,1000,y+9);context.stroke();
      }
    }
    surfaceCache={rough,finished};
    return surfaceCache;
  }
  function paint(ctx, w, h, progress, vibration, pose) {
    ctx.clearRect(0, 0, w, h);
    const steel = (x,y,x2,y2) => {
      const fill = ctx.createLinearGradient(x,y,x2,y2);
      ["#303a47","#bbc6cd","#f0f3f5","#768490","#273441"].forEach((c,i) => fill.addColorStop(i/4,c));
      return fill;
    };
    const rect = (x,y,a,b,color,r=4) => {
      ctx.fillStyle=color;ctx.beginPath();ctx.roundRect(x,y,a,b,r);ctx.fill();
    };
    const round = (x,y,r,color) => {
      ctx.fillStyle=color;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();
    };
    ctx.save();
      ctx.scale(w/1000,h/screedHeight);
      ctx.translate(0,-screedTop);
      const head = pose?.head ?? screedPosition(progress);
      const steelFace=(y,depth=35)=>steel(0,y,0,y+depth);
      const shape=(points,fill,stroke)=>{
        ctx.beginPath(); ctx.moveTo(...points[0]);
        for(const point of points.slice(1))ctx.lineTo(...point);
        ctx.closePath();ctx.fillStyle=fill;ctx.fill();
        if(stroke){ctx.strokeStyle=stroke;ctx.stroke();}
      };
      const line=(points,stroke,width=2)=>{
        ctx.beginPath();ctx.moveTo(...points[0]);
        for(const point of points.slice(1))ctx.lineTo(...point);
        ctx.strokeStyle=stroke;ctx.lineWidth=width;ctx.lineJoin="round";ctx.lineCap="round";ctx.stroke();
      };
      const slab=[[86,209],[1000,216],[993,437],[3,396]];
      shape(slab,"#444945","#626862");
      ctx.save();ctx.beginPath();ctx.moveTo(...slab[0]);
      for(const point of slab.slice(1))ctx.lineTo(...point);
      ctx.closePath();ctx.clip();
      const textures=concreteSurfaces();
      ctx.drawImage(textures.rough,0,0);
      if(pose){
        pose.strips.forEach((edge,i)=>{
          if(edge===null)return;
          ctx.save();
          ctx.beginPath();
          const top=i===0?208:stripSeam,bottom=i===0?stripSeam:445;
          const boundary=y=>edge+78-(y-222)*130/223;
          ctx.moveTo(boundary(top),top);ctx.lineTo(1000,top);ctx.lineTo(1000,bottom);ctx.lineTo(boundary(bottom),bottom);
          ctx.closePath();ctx.clip();
          ctx.drawImage(textures.finished,0,0);
          ctx.restore();
        });
      } else if(progress>=0){
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(head+78,222);ctx.lineTo(1000,222);ctx.lineTo(1000,445);ctx.lineTo(head-52,445);
        ctx.closePath();ctx.clip();
        ctx.drawImage(textures.finished,0,0);
        ctx.restore();
      }
      ctx.fillStyle="#080e13a9";ctx.beginPath();ctx.ellipse(212,297,169,39,-.04,0,Math.PI*2);ctx.fill();
      ctx.fillStyle="#10151969";ctx.beginPath();ctx.ellipse(head+15,338,91,25,-.72,0,Math.PI*2);ctx.fill();
      ctx.restore();
      function tire(x,y,r,far=false){
        const rubber=ctx.createRadialGradient(x-r*.3,y-r*.4,r*.15,x,y,r);
        rubber.addColorStop(0,"#454950");rubber.addColorStop(.72,"#262a2f");rubber.addColorStop(1,"#080a0e");
        ctx.save();ctx.translate(x,y);ctx.scale(.88,1);ctx.translate(-x,-y);
        round(x,y,r,rubber);
        for(let i=0;i<22;i++){
          ctx.save();ctx.translate(x,y);ctx.rotate(i*Math.PI/11);
          shape([[-8,-r+6],[0,-r+1],[9,-r+4],[2,-r+11]],i%2?"#47494a":"#24272b","#101215");
          ctx.restore();
        }
        round(x+1,y,r*.59,steel(x-r,y-r,x+r,y+r));
        round(x+1,y,r*.47,far?"#313943":"#252c33");
        round(x+1,y,r*.27,steel(x-11,y-9,x+11,y+10));
        for(let i=0;i<7;i++){const a=i*2*Math.PI/7;round(x+1+Math.cos(a)*r*.37,y+Math.sin(a)*r*.37,2.4,"#a0a6aa");}
        ctx.restore();
      }
      const chassisLift=pose?.chassisLift ?? 0;
      const jack=(x,y,len,mountX,mountY)=>{
        y-=chassisLift;
        mountY-=chassisLift;
        len+=chassisLift-(pose?20*(1-pose.jacks):0);
        // Box brackets carry the stabilizer load into the lower frame.
        shape([[x-8,y+3],[mountX,mountY-8],[mountX,mountY+10],[x-8,y+23]],"#434b4d","#151b20");
        shape([[x+7,y+14],[mountX,mountY+10],[x+7,y+30]],"#282f33","#182024");
        rect(x-6,y,12,len,steel(x-6,0,x+6,0),1);
        rect(x-9,y-5,19,len*.65,steel(x-9,0,x+10,0),2);
        line([[x-6,y],[x-6,y+len*.59]],"#b1b6b4",1.3);
        for(const offset of [7,19])round(x+5,y+offset,2,"#11191e");
        shape([[x-17,y+len],[x+12,y+len],[x+21,y+len+5],[x-10,y+len+5]],"#222b35","#7c8285");
      };
      ctx.save();ctx.translate(0,-chassisLift);
      tire(120,258,40,true);tire(243,243,35,true);
      ctx.restore();
      jack(104,225,76,132,235);jack(280,205,75,257,219);
      ctx.save();ctx.translate(0,-chassisLift);
      shape([[87,207],[269,189],[331,218],[140,251]],"#626c72","#12191f");
      shape([[140,251],[331,218],[331,247],[141,279]],steelFace(219,49),"#10151b");
      shape([[87,207],[140,251],[141,279],[87,237]],"#27313b","#0c1217");
      tire(155,276,49);tire(293,257,44);
      ctx.restore();
      jack(78,238,82,128,251);jack(329,225,70,303,239);
      ctx.save();ctx.translate(0,-chassisLift);
      // Separate rotating upper deck, slew bearing and access compartments.
      rect(155,209,114,34,steelFace(209,27),9);
      for(let x=163;x<266;x+=9)line([[x,232],[x,239]],"#263038",1.8);
      ctx.save();
      const slew=pose?.slew ?? 0;
      const pivotX=251;
      const reachScale=Math.cos(slew);
      const depthSlope=.32*Math.sin(slew);
      const tipDX=(head-pivotX)*(reachScale-1);
      const tipDY=(head-pivotX)*depthSlope;
      // Project travel along the horizontal ground plane. Screen vertical
      // stays the elevation axis, so the deck posts never pitch with the boom.
      ctx.translate(pivotX,0);
      ctx.transform(reachScale,depthSlope,0,1,0,0);
      ctx.translate(-pivotX,0);
      shape([[94,192],[252,164],[294,183],[135,214]],"#d1d5d2","#21282a");
      shape([[135,214],[294,183],[294,207],[135,239]],steelFace(204,35),"#1f292d");
      for(let x=144;x<279;x+=44){
        const y=213-(x-135)*.194;
        shape([[x,y+2],[x+38,y-5],[x+38,y+12],[x,y+19]],"#bbc0bd","#586265");
        line([[x+15,y+4],[x+21,y+3]],"#242f33",2.5);
      }
      line([[100,190],[91,167],[93,140],[105,137],[112,191]],"#737e81",4);
      // Engine enclosure and open elevated operator station.
      shape([[104,121],[175,106],[218,128],[148,146]],"#c2c8c9","#12191e");
      shape([[104,121],[148,146],[148,221],[104,193]],"#4a555c","#10191e");
      shape([[148,146],[218,128],[218,203],[148,221]],steelFace(133,88),"#26313a");
      shape([[150,151],[178,144],[178,184],[150,192]],"#22292c","#d1d6d2");
      for(let i=0;i<8;i++){const yy=155+i*4;line([[153,yy],[175,yy-5]],"#687476",1.4);}
      line([[182,144],[182,194]],"#606c70",1.2);
      ctx.save();ctx.translate(183,163);ctx.rotate(-.23);ctx.font="bold 9px Arial";ctx.fillStyle="#20262a";ctx.fillText("S-240",0,0);ctx.restore();
      shape([[186,172],[257,155],[290,170],[217,191]],"#242c34","#849098");
      shape([[217,191],[290,170],[290,185],[220,205]],"#3f4c59","#10161d");
      shape([[218,146],[235,144],[242,158],[226,162]],"#11161c","#6c757b");
      shape([[215,121],[230,117],[234,146],[218,150]],"#24282c","#737d84");
      shape([[258,119],[280,111],[284,142],[260,150]],"#313b46","#7d8791");
      line([[264,124],[258,100],[264,96],[282,93],[290,96],[290,155]],"#a9b5bf",3);
      line([[187,165],[184,113],[193,102],[229,93],[248,98],[249,143]],"#9ea9b1",3);
      line([[190,129],[240,117]],"#6f7c86",2);
      line([[148,207],[210,191]],"#1179d2",4);
      round(306,228,5,"#84caff");round(317,226,4,"#dcefff");
      // Broad nested box boom with greased wear rails, hoses and a suspended head.
      const frontY=190;
      function boom(x1,y1,x2,y2,height){
        shape([[x1,y1],[x2,y2],[x2+20,y2-12],[x1+20,y1-12]],"#819096","#121922");
        shape([[x1,y1],[x2,y2],[x2,y2+height],[x1,y1+height]],steelFace(y1,height),"#273039");
        line([[x1+5,y1+height-6],[x2-3,y2+height-6]],"#35424d");
      }
      const outsideEnd=323;
      const middleEnd=outsideEnd+Math.min(238,(head-screedRest)*.52);
      shape([[224,207],[239,166],[265,164],[278,195],[261,216]],steelFace(164,52),"#222b2f");
      boom(247,170,outsideEnd,170,42);
      boom(outsideEnd-2,176,middleEnd+9,176,33);
      boom(middleEnd+7,182,head,182,24);
      rect(outsideEnd-5,168,9,46,steelFace(170,35),1);
      rect(middleEnd+2,175,8,34,steelFace(177,25),1);
      shape([[237,205],[240,167],[253,164],[263,194],[258,207]],steelFace(166,39),"#253033");
      round(251,184,8,"#47565e");round(251,184,4.5,"#8a989e");
      line([[228,210],[250,194],[268,183]],"#242d32",7);
      line([[228,210],[250,194],[268,183]],"#9aa6ab",2);
      const hoseEnd=head-15;
      ctx.beginPath();ctx.moveTo(277,160);ctx.bezierCurveTo(320,156,Math.max(322,hoseEnd-85),172,hoseEnd,176);
      ctx.strokeStyle="#171c22";ctx.lineWidth=5;ctx.stroke();
      ctx.strokeStyle="#5e6971";ctx.lineWidth=1;ctx.stroke();
      ctx.restore();
      ctx.save();
      // Position the head at the projected boom tip with its masts upright.
      ctx.translate(tipDX,tipDY);
      if(pose){
        // Shorten the hanging linkage around its pin when the head is lifted.
        const liftScale=1-.145*pose.lift;
        ctx.translate(0,frontY);
        ctx.scale(1,liftScale);
        ctx.translate(0,-frontY);
      }
      rect(head-16,frontY-15,37,76,steelFace(frontY-12,72),3);
      round(head-3,frontY+6,5,"#171e25");
      const footY=315;
      // The working cross beam runs across the slab. Its centered drop linkage
      // shares the boom-tip position and follows the vibration of the head.
      const couplerY=footY+3+vibration;
      shape([[head-12,218],[head+15,218],[head+16,couplerY-8],[head-12,couplerY+3]],steelFace(218,98),"#222c33");
      rect(head-5,226,10,couplerY-222,steel(head-5,0,head+5,0),3);
      shape([[head-19,couplerY-9],[head+15,couplerY-18],[head+31,couplerY-8],[head+5,couplerY+6],[head-19,couplerY+7]],"#697980","#253039");
      round(head+4,couplerY-5,4.2,"#adbabe");
      line([[head-9,228],[head-10,couplerY-10]],"#343c41",2);
      const a=[head-56,footY+48+vibration],b=[head+95,footY-45+vibration];
      shape([[a[0]-10,a[1]-7],[b[0]-7,b[1]-7],[b[0]+12,b[1]+3],[a[0]+9,a[1]+6]],"#8b9699","#171e24");
      shape([[a[0]+9,a[1]+6],[b[0]+12,b[1]+3],[b[0]+10,b[1]+27],[a[0]+8,a[1]+34]],"#39444b","#131b20");
      for(let i=1;i<7;i++){
        const t=i/7,x=a[0]+(b[0]-a[0])*t,y=a[1]+(b[1]-a[1])*t;
        shape([[x-5,y+10],[x+14,y-2],[x+13,y+11],[x-5,y+23]],"#0e161b","#6e7c81");
      }
      line([[a[0]+8,a[1]+30],[b[0]+10,b[1]+24]],"#a6a9a5",3);
      line([[a[0]-4,a[1]-9],[b[0]+4,b[1]-11]],"#283640",8);
      for(const [x,y,len] of [[head-38,footY+38,156],[head+79,footY-48,135]]){
        rect(x-3,y-len,7,len,steel(x-3,0,x+4,0),0);
        rect(x-7,y-len+9,15,28,"#26383f",2);
        rect(x-5,y-len+12,11,19,"#17252b",1);
        for(let i=0;i<5;i++)rect(x-4,y-len+13+i*3.5,9,1,"#52828c",0);
        round(x+4,y-len+31,1.6,"#60e0b9");
        rect(x-5,y-len+6,11,4,"#1d70ae",1);
        line([[x-6,y-len+33],[x-9,y-len+47],[x-9,y-28]],"#252c31",1.4);
        rect(x-5,y-33,12,26,"#38464f",1);
      }
      ctx.beginPath();ctx.moveTo(head-14,frontY+4);
      ctx.bezierCurveTo(head+38,frontY+11,head+20,footY+54,head-36,footY+29);
      ctx.moveTo(head+14,frontY+11);
      ctx.bezierCurveTo(head+61,frontY+14,head+52,footY+3,head+80,footY-32);
      ctx.strokeStyle="#141b20";ctx.lineWidth=6;ctx.stroke();
      ctx.strokeStyle="#495661";ctx.lineWidth=1;ctx.stroke();
      ctx.restore();
      ctx.restore();
    ctx.restore();
  }
  const trowelAssetUrls = {
    body: "trowel-assets/j36-body.webp",
    arm: "trowel-assets/arm.webp",
    blade: "trowel-assets/j36-blade.webp"
  };

  function trowelPose(w,h,angle){
    const depth=(Math.cos(angle)+1)/2;
    return {x:w*(.5+Math.sin(angle)*.286),y:w*(.733+Math.cos(angle)*.116),depth,angle};
  }

  function bladeEmphasis(depth){
    return Math.max(0,Math.min(1,(depth-.976)/.024));
  }

  function trowelArt(stage,onReady,highlightCenter){
    const createLayer = name => {
      const canvas=element("canvas","trowel-layer "+name);
      canvas.setAttribute("aria-hidden","true");
      stage.append(canvas);
      return canvas;
    };
    const rotor=createLayer("trowel-rotor");
    const body=createLayer("trowel-body");
    const opening=createLayer("trowel-opening");
    const chassis=new Image(), arm=new Image(), blade=new Image();
    let ready=false, disposed=false, bodyWidth=0, bodyHeight=0, bodyScale=0;
    Promise.all([
      load(chassis,trowelAssetUrls.body),
      load(arm,trowelAssetUrls.arm),
      load(blade,trowelAssetUrls.blade)
    ]).then(()=>{
      if(disposed)return;
      ready=true;
      stage.dataset.art="ready";
      onReady();
    }).catch(()=>{
      if(!disposed)stage.dataset.art="unavailable";
    });
    function load(image,url){
      image.src=url;
      return image.decode();
    }
    function context(canvas,w,h,dpr){
      const width=Math.round(w*dpr), height=Math.round(h*dpr);
      if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
      const ctx=canvas.getContext("2d");
      ctx.setTransform(dpr,0,0,dpr,0,0);
      ctx.clearRect(0,0,w,h);
      return ctx;
    }
    function draw(w,h,dpr,rotation,count){
      if(!ready)return;
      if(w!==bodyWidth||h!==bodyHeight||dpr!==bodyScale){
        const background=context(body,w,h,dpr);
        background.drawImage(chassis,0,0,w,w);
        background.strokeStyle="#a8c8df70";
        background.lineWidth=Math.max(1,w*.0025);
        background.beginPath();
        background.moveTo(w*.386,w*.692);
        background.lineTo(w*.614,w*.692);
        background.stroke();
        bodyWidth=w;bodyHeight=h;bodyScale=dpr;
      }
      const rear=context(rotor,w,h,dpr);
      const front=context(opening,w,h,dpr);
      const poses=Array.from({length:count},(_,i)=>trowelPose(w,h,rotation+i*2*Math.PI/count))
        .sort((a,b)=>a.depth-b.depth);
      const foremost=poses.at(-1);
      const boost=bladeEmphasis(foremost.depth);
      for(const pose of poses){
        rear.save();
        rear.translate(w*.5,w*.733);
        rear.scale(1,.54);
        rear.rotate(-pose.angle);
        rear.drawImage(arm,arm.width*.426,arm.height*.073,arm.width*.148,arm.height*.627,
          -w*.024,-w*.014,w*.048,w*.196);
        if(pose!==foremost||boost<.99){
          rear.globalAlpha=pose===foremost?1-boost:1;
          // The major axis of every blade is the same as its own radial arm.
          rear.drawImage(blade,-w*.079,w*.152,w*.158,w*.218);
        }
        rear.restore();
      }
      if(boost>0){
        const emphasis=highlightCenter?1+.24*boost:1;
        const wide=w*(.158+.046*boost)*emphasis;
        const standardLength=w*(.218+.012*boost);
        const length=standardLength*emphasis;
        const root=w*.127-(length-standardLength)/2;
        front.save();
        front.globalAlpha=boost;
        front.translate(w*.5,w*.733);
        front.scale(1,.66);
        front.rotate(-foremost.angle);
        // The near edge is wider, while the mounting end meets the radial arm.
        const bands=22;
        for(let row=0;row<bands;row++){
          const ratio=row/bands;
          const bandWidth=wide*(.83+.17*ratio);
          front.drawImage(blade,0,blade.height*ratio,blade.width,blade.height/bands,
            -bandWidth/2,root+length*ratio,bandWidth,length/bands+.25);
        }
        const light=front.createLinearGradient(-wide/2,0,wide/2,0);
        light.addColorStop(0,"#29a2f83a");
        light.addColorStop(.5,"#68c9ffea");
        light.addColorStop(1,"#29a2f83a");
        front.strokeStyle=light;
        front.shadowColor="#008dffb3";
        front.shadowBlur=w*(highlightCenter?.021:.014);
        front.lineWidth=Math.max(1,w*.0035);
        front.beginPath();
        front.moveTo(-wide*.46,root+length);
        front.lineTo(wide*.46,root+length);
        front.stroke();
        front.restore();
      }
    }
    return {draw,dispose(){disposed=true;}};
  }

  function render() {
    const cards = [...grid.querySelectorAll("a[data-category-key]")];
    const type = request === "mobile-storefront" ? (mobile.matches ? storeTrowel && "trowel" : storeScreed && "screed") :
      request === "saved" ? (mobile.matches ? (settings.trowel && "trowel") : (settings.screed && "screed")) : request;
    const signature = JSON.stringify([type,document.documentElement.lang,cards.map(card => [card.hash,card.querySelector("h3")?.textContent])]);
    if (previous === signature) return;
    previous = signature;
    cleanup();
    grid.classList.remove("mobile-original-grid-hidden","screed-original-grid-hidden");
    region.replaceChildren();
    region.hidden = !type || !cards.length;
    if(region.hidden) return;
    let active=0, rotation=0, progress=-1, frame=0, page=0, vibration=0;
    const wheel = type === "trowel";
    const inlineTrowel = wheel && request === "mobile-storefront";
    region.classList.toggle("mobile-trowel-inline",inlineTrowel);
    const canMove = settings.motion && !reduced.matches;
    let passStatus;
    let pose=!wheel && !singlePass ? twoPassPose(canMove?0:twoPassDuration) : null;
    region.classList.toggle("desktop-screed-inline",!wheel && request==="mobile-storefront");
    if(!inlineTrowel && request!=="mobile-storefront")region.append(element("h2","",wheel ? translate("Power trowel category selector","Selector de categor�as de allanadora") : translate("Laser screed category selector","Selector de categor�as de regla l�ser")));
    const stage = element("div","appearance-stage "+type);
    if(inlineTrowel){
      stage.setAttribute("role","group");
      stage.setAttribute("aria-label",translate("Power trowel category selector","Selector de categor�as de allanadora"));
    }
    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden","true");
    const art=wheel?trowelArt(stage,draw,inlineTrowel):null;
    if(!wheel)stage.append(canvas);
    if(phoneScreed){
      region.classList.add("phone-screed-preview");
      region.append(element("p","phone-screed-hint",translate(
        "Turn your phone sideways for a wider view, or scroll across the scene.",
        "Gira tu tel�fono para ver m�s, o despl�zate de lado a lado."
      )));
      const viewport=element("div","phone-screed-viewport");
      viewport.append(stage);
      region.append(viewport);
    } else region.append(stage);
    if(inlineTrowel){
      const cue=element("div","trowel-spin-cue");
      cue.append(
        element("span","",translate("SPIN BLADES","GIRA LAS ASPAS")),
        element("span","",translate("FOR MORE","PARA VER MÁS"))
      );
      const ns="http://www.w3.org/2000/svg";
      const arrow=document.createElementNS(ns,"svg");
      arrow.setAttribute("viewBox","0 0 60 54");
      arrow.setAttribute("aria-hidden","true");
      const path=document.createElementNS(ns,"path");
      path.setAttribute("d","M12 5 C42 5 49 26 31 44 M32 30 L29 46 L45 43");
      arrow.append(path);
      cue.append(arrow);
      stage.append(cue);
    }
    const options = element("div","appearance-links");
    const selected = element("p","appearance-selected");
    selected.setAttribute("aria-live","polite");
    const productArt = new Map([
      ["power trowel blades", "combination-blades"],
      ["concrete finishing tools", "finishing-tools"],
      ["diamond blades & skid plates", "diamond-blade"],
      ["joint protectors", "joint-protectors"],
      ["equipment replacement parts", "replacement-parts"],
      ["jobsite tools & accessories", "jobsite-accessories"],
      ["chop saw blades", "cutoff-wheel"]
    ]);
    const links = cards.map((card,i) => {
      const title = card.querySelector("h3")?.textContent.trim() || card.textContent.trim();
      const icon = card.querySelector(".emoji")?.textContent.trim() || "?";
      const link = element("a","appearance-link");
      const image = element("span","appearance-icon",icon);
      image.setAttribute("aria-hidden","true");
      link.href=card.href;
      link.setAttribute("aria-label",title);
      const product = inlineTrowel && productArt.get(card.dataset.categoryKey);
      if(product){
        const photo=element("img","trowel-product-photo"+(product==="cutoff-wheel"?" trowel-cutoff-wheel":""));
        photo.src=product==="cutoff-wheel"?"assets/share-chop-saw-blade.jpg":"trowel-assets/categories/"+product+".webp";
        photo.alt="";
        photo.draggable=false;
        link.append(photo);
      } else link.append(image,element("span","appearance-label",title));
      if (wheel) {
        link.addEventListener("focus",()=>{if(link.matches(":focus-visible") && active!==i%7)select(i%7);});
        link.addEventListener("click",event=>{
          const step=turn()/Math.min(7,links.length-page*7);
          const angle=rotation+i%7*step;
          if(inlineTrowel ? bladeEmphasis((Math.cos(angle)+1)/2)===0 : Math.cos(angle)<.98){
            event.preventDefault();
            select(i%7);
          }
        });
      }
      return link;
    });
    function turn(){return 2*Math.PI;}
    function select(index,relative=0){
      const count=Math.min(7,links.length-page*7);
      const step=turn()/count;
      active=(index+count)%count;
      if(!preview)window.copeStoreNavigation?.rememberBlade(links[page*7+active]?.hash);
      const start=rotation;
      let destination=-active*step;
      destination+=Math.round((start-destination)/turn())*turn();
      if(relative && count===2)destination=start-relative*step;
      cancelAnimationFrame(frame);
      if(!canMove || Math.abs(destination-start)<.01){rotation=destination;draw();return;}
      let began;
      const animate=now=>{
        began??=now;
        const elapsed=Math.min(1,(now-began)/290);
        rotation=start+(destination-start)*(1-(1-elapsed)**3);
        draw();
        if(elapsed<1) frame=requestAnimationFrame(animate);
      };
      frame=requestAnimationFrame(animate);
    }
    let slabLinks=[];
    if(wheel && !preview){const wanted=window.copeStoreNavigation?.selectedBlade();const idx=links.findIndex(link=>link.hash===wanted);if(idx>=0){page=Math.floor(idx/7);active=idx%7;rotation=-active*turn()/Math.min(7,links.length-page*7);}}
    if (wheel) {
      stage.append(...links);
      region.append(selected);
      region.append(inlineTrowel
        ? element("p","trowel-swipe-hint",translate("Tap blade to shop.","Toca el aspa para comprar."))
        : element("p","trowel-tap-hint",translate("Tap blade to shop category","Toca la aspa para ver la categor�a")));
      const controls = element("div","appearance-actions");
      const move = delta => select(active+delta,delta);
      stage.addEventListener("keydown",event=>{
        if(event.key!=="ArrowLeft"&&event.key!=="ArrowRight")return;
        event.preventDefault();
        move(event.key==="ArrowRight"?1:-1);
        links[page*7+active].focus();
      });
      for(const [delta,caption] of [[-1,translate("Previous category","Categor�a anterior")],[1,translate("Next category","Siguiente categor�a")]]) {
        const button=element("button","appearance-button",inlineTrowel
          ? (delta<0?"‹ ":"")+caption+(delta>0?" ›":"") : caption);
        button.type="button";
        button.setAttribute("aria-label",caption);
        button.onclick=()=>move(delta);
        controls.append(button);
      }
      region.append(controls);
      if(!inlineTrowel)region.append(element("p","trowel-swipe-hint",translate("Swipe to rotate blades","Desliza para girar las aspas")));
      const pages = Math.ceil(links.length/7);
      if (pages > 1) {
        const group=element("button","appearance-button");group.type="button";
        const label=()=>{group.textContent=translate("More categories","M�s categor�as")+" ("+(page+1)+"/"+pages+")";};
        group.onclick=()=>{cancelAnimationFrame(frame);page=(page+1)%pages;active=0;rotation=0;label();draw();};
        label();
        controls.append(group);
      }
      let pointer=null, dragDistance=0, suppressClick=false;
      stage.onpointerdown=e=>{
        if(!e.isPrimary||e.button!==0)return;
        pointer=e.clientX;dragDistance=0;suppressClick=false;
      };
      stage.onpointermove=e=>{
        if(!e.isPrimary||pointer===null)return;
        const delta=e.clientX-pointer;
        dragDistance+=Math.abs(delta);pointer=e.clientX;
        if(dragDistance<=7)return;
        cancelAnimationFrame(frame);
        rotation+=delta/Math.max(50,stage.clientWidth/3);
        stage.setPointerCapture(e.pointerId);
        draw();
      };
      const finishDrag=e=>{
        if(!e.isPrimary||pointer===null)return;
        pointer=null;
        suppressClick=dragDistance>7;
        if(!suppressClick)return;
        const count=Math.min(7,links.length-page*7);
        const index=Math.round(-rotation*count/turn());
        select((index%count+count)%count);
      };
      stage.onpointerup=finishDrag;
      stage.onpointercancel=finishDrag;
      stage.addEventListener("click",e=>{if(suppressClick){e.preventDefault();suppressClick=false;}},true);
    } else {
      slabLinks=links.slice(0,7).map((link,i)=>{
        const overlay=link.cloneNode(true);
        overlay.classList.add("screed-slab-category");
        overlay.style.left=screedCategoryPositions[i].x+"%";
        overlay.style.top=screedCategoryPositions[i].y+"%";
        const categoryKey=cards[i].dataset.categoryKey;
        if(screedBladeIcons[categoryKey]){
          const icon=overlay.querySelector(".appearance-icon");
          const blade=document.createElement("img");
          blade.src=new URL(screedBladeIcons[categoryKey],document.baseURI).href;
          blade.alt="";
          icon.replaceChildren(blade);
        }
        const shortLabel=screedShortLabels[categoryKey];
        if(shortLabel)overlay.querySelector(".appearance-label").textContent=translate(...shortLabel);
        overlay.hidden=true;
        stage.append(overlay);
        return overlay;
      });
      options.append(...links.slice(slabLinks.length));
      region.append(element("p","screed-shop-hint",translate("Click a category to shop","Haz clic en una categor�a para comprar")));
      if(options.childElementCount)region.append(options);
      if(pose && preview){
        passStatus=element("p","screed-shop-hint");
        region.append(passStatus);
      }
      if(canMove){
        const skip=element("button","appearance-button",translate("Skip animation","Saltar animaci�n"));
        const replayLabel=translate("Replay animation","Repetir animaci�n");
        const skipLabel=skip.textContent;
        skip.type="button";
        region.append(skip);
        let start;
        const animate=now=>{
          start??=now;
          const elapsed=now-start;
          const ease=t=>t*t*(3-2*t);
          progress=elapsed<1130 ? ease(elapsed/1130)-1 : ease(Math.min(1,(elapsed-1130)/3500));
          if(pose){
            pose=twoPassPose(elapsed);
            progress=elapsed>=twoPassDuration?1:0;
          }
          vibration=pose?.vibration ?? (progress>0&&progress<1?Math.sin(elapsed*.095)*.7*Math.sin(progress*Math.PI):0);
          draw();
          if(progress<1)frame=requestAnimationFrame(animate);
          else skip.textContent=replayLabel;
        };
        skip.onclick=()=>{
          if(progress<1){cancelAnimationFrame(frame);progress=1;if(pose)pose=twoPassPose(twoPassDuration);vibration=0;draw();skip.textContent=replayLabel;return;}
          start=undefined;progress=-1;if(pose)pose=twoPassPose(0);vibration=0;skip.textContent=skipLabel;draw();frame=requestAnimationFrame(animate);
        };
        frame=requestAnimationFrame(animate);
      } else progress=1;
    }
    function draw(){
      const w=stage.clientWidth,h=stage.clientHeight;
      if(!w || !h) return;
      const dpr=Math.min(2,devicePixelRatio || 1);
      const visible=wheel ? links.slice(page*7,(page+1)*7) : links;
      if(wheel) {
        art.draw(w,h,dpr,rotation,visible.length);
        if(inlineTrowel&& stage.dataset.art==="ready")grid.classList.add("mobile-original-grid-hidden");
        links.forEach(link=>{link.hidden=!visible.includes(link);});
        visible.forEach((link,i)=>{
          const angle=rotation+i*turn()/visible.length;
          const pose=trowelPose(w,h,angle);
          const emphasis=bladeEmphasis(pose.depth);
          const inOpening=emphasis>0&&(inlineTrowel||i===active);
          if(inlineTrowel){
            link.style.setProperty("--blade-emphasis",String(emphasis));
            link.style.setProperty("--product-visibility",String(Math.max(0,Math.min(1,(pose.depth-.86)/.11))));
          }
          link.style.left=(inOpening?w/2+Math.sin(angle)*w*.176:pose.x)+"px";
          link.style.top=(inOpening?w*(.733+Math.cos(angle)*.165):pose.y)+"px";
          link.classList.toggle("is-in-opening",inOpening);
          link.classList.toggle("is-selected",i===active);
          if(i===active)link.setAttribute("aria-current","true");
          else link.removeAttribute("aria-current");
        });
        const displayed=inlineTrowel ? visible.find(link=>link.classList.contains("is-in-opening")) || visible[active] : visible[active];
        const categoryName=displayed.getAttribute("aria-label");
        if(selected.textContent!==categoryName)selected.textContent=categoryName;
      } else {
        if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);}
        const ctx=canvas.getContext("2d");
        ctx.setTransform(dpr,0,0,dpr,0,0);
        paint(ctx,w,h,progress,vibration,pose);
        if(passStatus){
          const message=progress===1?translate("Two-pass preview � Complete","Vista de dos pasadas � Completa"):pose.strips[0]===screedRest?translate("Two-pass preview � Pass 2 of 2","Vista de dos pasadas � Pasada 2 de 2"):translate("Two-pass preview � Pass 1 of 2","Vista de dos pasadas � Pasada 1 de 2");
          if(passStatus.textContent!==message)passStatus.textContent=message;
        }
        const head=screedPosition(progress);
        links.forEach((link,i)=>{
          const position=screedCategoryPositions[i];
          if(!slabLinks[i])return;
          const top=position.y*screedHeight/100+screedTop-32*screedHeight/h;
          const revealEdge=head+78-(top-222)*130/223;
          const strip=pose?.strips[i<4?0:1];
          const passFinished=strip===screedRest;
          slabLinks[i].hidden=pose
            ? strip===null||(!passFinished&&position.x*10-56<strip+78-(top-222)*130/223)
            : progress<0||(progress<1&&position.x*10-56<revealEdge);
        });
        grid.classList.add("screed-original-grid-hidden");
      }
    }
    const size=new ResizeObserver(draw);
    size.observe(stage);
    cleanup=()=>{size.disconnect();cancelAnimationFrame(frame);art?.dispose();};
    draw();
  }
  render();
  window.addEventListener("storefront-desktop-layout",event=>{
    if(!preview)return;
    storeScreed=event.detail===true;
    render();
  });
  window.addEventListener("storefront-mobile-layout",event=>{
    storeTrowel=event.detail===true;
    render();
  });
  if(request==="mobile-storefront" && !preview && window.mobileStorefrontSetting){
    window.mobileStorefrontSetting.then(enabled=>{storeTrowel=enabled;render();});
  }
  window.addEventListener("catalog-views-ready",render);
  mobile.addEventListener("change",render);
  reduced.addEventListener("change",()=>{previous="";render();});
  new MutationObserver(render).observe(grid,{childList:true,subtree:true,characterData:true});
  new MutationObserver(render).observe(document.documentElement,{attributes:true,attributeFilter:["lang"]});
})();

