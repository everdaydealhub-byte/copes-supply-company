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
  const request = (local || preview) && requested ? requested : integrated ? "mobile-storefront" : null;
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
  function paint(ctx, w, h, progress) {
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
      ctx.scale(w/1000,h/445);
      const head = 340 + 503 * (1-Math.abs(progress));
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
      const slab=[[98,212],[985,238],[923,424],[15,390]];
      shape(slab,"#444945","#626862");
      ctx.save();ctx.beginPath();ctx.moveTo(...slab[0]);
      for(const point of slab.slice(1))ctx.lineTo(...point);
      ctx.closePath();ctx.clip();
      // Sand, stone and mottled cement are anchored to the slab during the pass.
      for(let i=0;i<2800;i++){
        const x=(i*7919)%1009,y=213+(i*193)%216;
        const size=1+(i%7)*.65;
        ctx.fillStyle=["#31363470","#65706a80","#a0a5a142","#25282575"][i%4];
        ctx.fillRect(x,y,size,size*.55);
        if(i%6===0){ctx.fillStyle="#c0c5ba50";ctx.fillRect(x,y-1,size*.65,.7);}
      }
      if(progress>=0){
        const finish=ctx.createLinearGradient(0,240,0,428);
        finish.addColorStop(0,"#727974");finish.addColorStop(.58,"#8d9288");finish.addColorStop(1,"#777e75");
        ctx.save();ctx.beginPath();
        ctx.moveTo(head+75,222);ctx.lineTo(1000,222);ctx.lineTo(1000,440);ctx.lineTo(head-46,440);ctx.closePath();ctx.clip();
        ctx.fillStyle=finish;ctx.fillRect(0,222,1000,218);
        for(let i=0;i<2200;i++){
          const x=(i*3581)%1009,y=222+(i*191)%219;
          ctx.fillStyle=i%2?"#272e2419":"#f0f1e01a";ctx.fillRect(x,y,1+(i%8)*.6,.65);
        }
        for(let i=0;i<12;i++){const y=258+i*13;line([[head+82-(y-222)*.55,y],[985,y+15]],i%3?"#d9d9ca13":"#333c321c",.75);}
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
      const jack=(x,y,len)=>{
        rect(x-6,y,12,len,steel(x-6,0,x+6,0),1);
        rect(x-8,y-5,16,len*.56,"#303843",2);
        shape([[x-17,y+len],[x+12,y+len],[x+21,y+len+5],[x-10,y+len+5]],"#222b35","#7c8285");
      };
      tire(120,258,40,true);tire(243,243,35,true);
      jack(104,225,76);jack(280,205,75);
      shape([[87,207],[269,189],[331,218],[140,251]],"#626c72","#12191f");
      shape([[140,251],[331,218],[331,247],[141,279]],steelFace(219,49),"#10151b");
      shape([[87,207],[140,251],[141,279],[87,237]],"#27313b","#0c1217");
      tire(155,276,49);tire(293,257,44);
      jack(72,234,82);jack(329,215,70);
      // Engine enclosure and open elevated operator station.
      shape([[104,121],[175,106],[218,128],[148,146]],"#c2c8c9","#12191e");
      shape([[104,121],[148,146],[148,221],[104,193]],"#4a555c","#10191e");
      shape([[148,146],[218,128],[218,203],[148,221]],steelFace(133,88),"#26313a");
      for(let i=0;i<10;i++){const yy=149+i*5;line([[155,yy],[184,yy-7]],"#333b40",2);}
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
      const tilt=(head-340)*.033, frontY=197+tilt;
      function boom(x1,y1,x2,y2,height){
        shape([[x1,y1],[x2,y2],[x2+20,y2-12],[x1+20,y1-12]],"#819096","#121922");
        shape([[x1,y1],[x2,y2],[x2,y2+height],[x1,y1+height]],steelFace(y1,height),"#273039");
        line([[x1+5,y1+height-6],[x2-3,y2+height-6]],"#35424d");
      }
      boom(264,170,Math.max(311,head*.47+127),183,37);
      boom(Math.max(290,head*.43+97),184,head,frontY,29);
      if(head>540)boom(head*.72,195,head,frontY+3,20);
      line([[275,165],[420,171],[head-24,frontY-12]],"#171d22",5);
      line([[275,163],[422,169],[head-24,frontY-14]],"#56616a",1);
      rect(head-16,frontY-15,37,76,steelFace(frontY-12,72),3);
      round(head-3,frontY+6,5,"#171e25");
      const footY=318+tilt*.55;
      const a=[head-56,footY+48],b=[head+95,footY-45];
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
        rect(x-6,y-len+12,13,22,"#35505f",2);
        rect(x-5,y-len+15,11,5,"#28a0f9",1);
        rect(x-5,y-33,12,26,"#38464f",1);
      }
      ctx.beginPath();ctx.moveTo(head-14,frontY+4);
      ctx.bezierCurveTo(head+38,frontY+11,head+20,footY+54,head-36,footY+29);
      ctx.moveTo(head+14,frontY+11);
      ctx.bezierCurveTo(head+61,frontY+14,head+52,footY+3,head+80,footY-32);
      ctx.strokeStyle="#141b20";ctx.lineWidth=6;ctx.stroke();
      ctx.strokeStyle="#495661";ctx.lineWidth=1;ctx.stroke();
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

  function trowelArt(stage,onReady){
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
      const boost=foremost.depth>.976?Math.min(1,(foremost.depth-.976)/.024):0;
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
        const wide=w*(.158+.046*boost), length=w*(.218+.012*boost);
        const root=w*.127;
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
        front.shadowBlur=w*.014;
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
    const type = request === "mobile-storefront" ? (mobile.matches && storeTrowel && "trowel") :
      request === "saved" ? (mobile.matches ? (settings.trowel && "trowel") : (settings.screed && "screed")) : request;
    const signature = JSON.stringify([type,document.documentElement.lang,cards.map(card => [card.hash,card.querySelector("h3")?.textContent])]);
    if (previous === signature) return;
    previous = signature;
    cleanup();
    grid.classList.remove("mobile-original-grid-hidden");
    region.replaceChildren();
    region.hidden = !type || !cards.length;
    if(region.hidden) return;
    let active=0, rotation=0, progress=-1, frame=0, page=0;
    const wheel = type === "trowel";
    const inlineTrowel = wheel && request === "mobile-storefront";
    region.classList.toggle("mobile-trowel-inline",inlineTrowel);
    const canMove = settings.motion && !reduced.matches;
    if(!inlineTrowel)region.append(element("h2","",wheel ? translate("Power trowel category selector","Selector de categorías de allanadora") : translate("Laser screed category selector","Selector de categorías de regla láser")));
    const stage = element("div","appearance-stage "+type);
    if(inlineTrowel){
      stage.setAttribute("role","group");
      stage.setAttribute("aria-label",translate("Power trowel category selector","Selector de categorías de allanadora"));
    }
    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden","true");
    const art=wheel?trowelArt(stage,draw):null;
    if(!wheel)stage.append(canvas);
    region.append(stage);
    const options = element("div","appearance-links");
    const selected = element("p","appearance-selected");
    selected.setAttribute("aria-live","polite");
    const links = cards.map((card,i) => {
      const title = card.querySelector("h3")?.textContent.trim() || card.textContent.trim();
      const icon = card.querySelector(".emoji")?.textContent.trim() || "◆";
      const link = element("a","appearance-link");
      const image = element("span","appearance-icon",icon);
      image.setAttribute("aria-hidden","true");
      link.href=card.href;
      link.setAttribute("aria-label",title);
      link.append(image,element("span","appearance-label",title));
      if (wheel) {
        link.addEventListener("focus",()=>{if(link.matches(":focus-visible") && active!==i%7)select(i%7);});
        link.addEventListener("click",event=>{
          const step=turn()/Math.min(7,links.length-page*7);
          const angle=rotation+i%7*step;
          if(Math.cos(angle)<.98){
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
    if (wheel) {
      stage.append(...links);
      region.append(selected);
      region.append(element("p","trowel-tap-hint",translate("Tap blade to shop category","Toca la aspa para ver la categoría")));
      const controls = element("div","appearance-actions");
      const move = delta => select(active+delta,delta);
      stage.addEventListener("keydown",event=>{
        if(event.key!=="ArrowLeft"&&event.key!=="ArrowRight")return;
        event.preventDefault();
        move(event.key==="ArrowRight"?1:-1);
        links[page*7+active].focus();
      });
      for(const [delta,caption] of [[-1,translate("Previous category","Categoría anterior")],[1,translate("Next category","Siguiente categoría")]]) {
        const button=element("button","appearance-button",caption);button.type="button";button.onclick=()=>move(delta);controls.append(button);
      }
      region.append(controls);
      region.append(element("p","trowel-swipe-hint",translate("Swipe to rotate blades","Desliza para girar las aspas")));
      const pages = Math.ceil(links.length/7);
      if (pages > 1) {
        const group=element("button","appearance-button");group.type="button";
        const label=()=>{group.textContent=translate("More categories","Más categorías")+" ("+(page+1)+"/"+pages+")";};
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
      options.append(...links);
      region.append(options);
      if(canMove){
        const skip=element("button","appearance-button",translate("Skip animation","Saltar animación"));
        const replayLabel=translate("Replay animation","Repetir animación");
        const skipLabel=skip.textContent;
        skip.type="button";
        region.append(skip);
        let start;
        const animate=now=>{start??=now;const elapsed=now-start;progress=elapsed<850 ? elapsed/850-1 : Math.min(1,(elapsed-850)/3600);draw();if(progress<1)frame=requestAnimationFrame(animate);else skip.textContent=replayLabel;};
        skip.onclick=()=>{
          if(progress<1){cancelAnimationFrame(frame);progress=1;draw();skip.textContent=replayLabel;return;}
          start=undefined;progress=-1;skip.textContent=skipLabel;draw();frame=requestAnimationFrame(animate);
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
          const inOpening=i===active&&pose.depth>.976;
          link.style.left=(inOpening?w/2+Math.sin(angle)*w*.176:pose.x)+"px";
          link.style.top=(inOpening?w*(.733+Math.cos(angle)*.165):pose.y)+"px";
          link.classList.toggle("is-in-opening",inOpening);
          link.classList.toggle("is-selected",i===active);
          if(i===active)link.setAttribute("aria-current","true");
          else link.removeAttribute("aria-current");
        });
        selected.textContent=visible[active].getAttribute("aria-label");
      } else {
        if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);}
        const ctx=canvas.getContext("2d");
        ctx.setTransform(dpr,0,0,dpr,0,0);
        paint(ctx,w,h,progress);
        links.forEach((link,i)=>link.classList.toggle("is-revealed",progress >= (i+1)/links.length));
        const count=Math.min(7,links.length);
        ctx.save();
        ctx.scale(w/1000,h/445);
        ctx.textAlign="center";
        for(let i=0;i<count;i++){
          const x=890-i*84;
          if(progress<0 || (progress<1 && x-31 < 340+503*(1-progress)))continue;
          ctx.font="23px system-ui";
          ctx.fillText(links[i].firstChild.textContent,x,352);
          ctx.font="700 12px system-ui";
          ctx.fillStyle="#111c22";
          const words=links[i].getAttribute("aria-label").split(/\s+/);
          let line="",y=370;
          for(const word of words){
            const extended=line?line+" "+word:word;
            if(line && ctx.measureText(extended).width>77){ctx.fillText(line,x,y,77);line=word;y+=13;}
            else line=extended;
          }
          if(line)ctx.fillText(line,x,y,77);
        }
        ctx.restore();
      }
    }
    const size=new ResizeObserver(draw);
    size.observe(stage);
    cleanup=()=>{size.disconnect();cancelAnimationFrame(frame);art?.dispose();};
    draw();
  }
  render();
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
