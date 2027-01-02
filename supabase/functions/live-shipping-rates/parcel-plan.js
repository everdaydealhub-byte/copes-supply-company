export const MAX_PARCELS = 8;

const measured = value => value !== null && value !== "" && Number(value) > 0 && Number.isFinite(Number(value));
const dimensions = values => values.map(Number).sort((a,b) => b-a);
const fits = (inner, outer) => inner.every((value,index) => value <= outer[index]);
const rounding = value => Math.ceil(Number(value)*10)/10;
const payload = (d,w,box) => ({length:rounding(d[0]),width:rounding(d[1]),height:rounding(d[2]),
    weight_oz:Math.ceil(w),...(box ? {box_id:box.id} : {})});

export function planParcels(items, products, profiles) {
    const boxes = profiles.filter(b =>
        [b.length_in,b.width_in,b.height_in,b.max_packed_oz].every(measured) &&
        b.empty_oz !== null && Number(b.empty_oz)>=0
    ).map(b => ({...b,outer:[b.length_in,b.width_in,b.height_in].map(Number),
        inner:[b.inner_length_in,b.inner_width_in,b.inner_height_in].every(measured)
            ? dimensions([b.inner_length_in,b.inner_width_in,b.inner_height_in]) : null
    })).sort((a,b) => a.outer.reduce((x,y)=>x*y,1)-b.outer.reduce((x,y)=>x*y,1));
    const clamp = parcels => {
        if (!parcels.length || parcels.length > MAX_PARCELS ||
            parcels.some(p=>Math.max(p.length,p.width,p.height)>108 || p.weight_oz>2400)) {
            throw Error("This cart exceeds automatic parcel limits. Please request a shipping quote.");
        }
        return parcels;
    };
    const measuredItems = items.map(item => {
        const p=products.find(product=>product.sku===item.sku);
        if (!p) throw Error("The cart contains a product that is no longer available.");
        return {...item,p};
    });
    const pieces = items.reduce((sum,p)=>sum+p.pieces_per_pack*p.quantity,0);
    if (items.every(i=>i.pieces_per_pack>0) && items.reduce((sum,i)=>sum+i.quantity,0)>1 &&
        measuredItems.every(i=>measured(i.p.bagged_weight_oz))) {
        const weight=measuredItems.reduce((sum,i)=>sum+Number(i.p.bagged_weight_oz)*i.quantity,0);
        const box=boxes.find(b=>pieces<=Number(b.protector_capacity) &&
            Math.ceil(weight+Number(b.empty_oz))<=Number(b.max_packed_oz));
        if(box) return clamp([payload(box.outer,weight+Number(box.empty_oz),box)]);
    }
    const qty=items.reduce((sum,i)=>sum+i.quantity,0);
    if (qty>5000) throw Error("Please request a shipping quote for this quantity.");
    const units = [];
    for (const i of measuredItems) {
        const p=i.p;
        if (![p.box_length_in,p.box_width_in,p.box_height_in,p.packed_weight_oz].every(measured))
            throw Error("Shipping measurements are needed for " + p.name + ". Please request a shipping quote.");
        const unit={d:dimensions([p.box_length_in,p.box_width_in,p.box_height_in]),w:Number(p.packed_weight_oz)};
        for(let n=0;n<i.quantity;n++) units.push(unit);
    }
    units.sort((a,b)=>b.d[0]-a.d[0] || b.d[1]-a.d[1] || b.d[2]-a.d[2]);
    const groups=[];
    const findBox=(d,w)=>boxes.find(b=>b.inner && fits(dimensions(d),b.inner) &&
        Math.ceil(w+Number(b.empty_oz))<=Number(b.max_packed_oz));
    for(const unit of units) {
        let found=false;
        for(const g of groups) {
            const combined=[Math.max(g.d[0],unit.d[0]),Math.max(g.d[1],unit.d[1]),g.d[2]+unit.d[2]];
            const box=findBox(combined,g.w+unit.w);
            if(!box) continue;
            g.d=combined;
            g.w+=unit.w;
            g.box=box;
            found=true;
            break;
        }
        if (!found) groups.push({d:unit.d,w:unit.w,box:null});
        if (groups.length>MAX_PARCELS) throw Error("This cart needs more than eight parcels. Please request a quote.");
    }
    return clamp(groups.map(g=>g.box?payload(g.box.outer,g.w+Number(g.box.empty_oz),g.box):payload(g.d,g.w)));
}

export function combineParcelRates(rateLists, test, maxCents=1000000) {
    const available=rateLists.map(list=>{
        const best=new Map();
        for(const r of list) {
            if(r.test!==test || !["UPS","USPS"].includes(r.provider) || r.currency!=="USD" ||
                !/^[a-f0-9]{32}$/i.test(r.object_id||"") || !r.servicelevel?.name || !r.servicelevel?.token ||
                !/^\d+(\.\d{1,2})?$/.test(String(r.amount))) continue;
            const cents=Math.round(Number(r.amount)*100);
            if(!Number.isSafeInteger(cents)||cents<1||cents>maxCents) continue;
            const key=r.provider+"|"+r.servicelevel.token;
            if(!best.has(key)||best.get(key).cents>cents)
                best.set(key,{carrier:r.provider,service:r.servicelevel.name,cents,id:r.object_id,estimated_days:r.estimated_days});
        }
        return best;
    });
    if(!available.length)return [];
    return [...available[0]].flatMap(([key,first])=>{
        const parts=available.map(map=>map.get(key));
        if(parts.some(part=>!part))return [];
        const cents=parts.reduce((sum,part)=>sum+part.cents,0);
        if(cents>maxCents)return [];
        return [{carrier:first.carrier,service:first.service,cents,rate_id:crypto.randomUUID(),
            parcel_rates:parts.map(part=>({id:part.id,cents:part.cents})),
            ...(parts.every(p=>Number.isInteger(p.estimated_days)&&p.estimated_days>0&&p.estimated_days<=60)?{estimated_days:Math.max(...parts.map(p=>p.estimated_days))}:{})}];
    }).sort((a,b)=>a.cents-b.cents);
}

export function carrierParcel(p) {
    return {length:String(p.length),width:String(p.width),height:String(p.height),
        weight:String(p.weight_oz),distance_unit:"in",mass_unit:"oz"};
}

export function orderDelivery(scans, orderCreated, now = Date.now()) {
    const count=scans.filter(scan=>scan?.status==="DELIVERED").length;
    if(!scans.length || count!==scans.length) return null;
    const dates=scans.map(scan=>Date.parse(scan.status_date||""));
    const created=Date.parse(orderCreated);
    // If even one carrier omits a reliable timestamp, start the review clock from confirmation.
    const latest=dates.every(timestamp=>Number.isFinite(timestamp)&&timestamp>=created&&timestamp<=now)
        ? Math.max(...dates) : now;
    return new Date(latest).toISOString();
}
