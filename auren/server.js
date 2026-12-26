const http=require('http'),fs=require('fs'),crypto=require('crypto');
const {PORT=3000,RAZORPAY_KEY_ID:KEY,RAZORPAY_KEY_SECRET:SECRET,COD_ENABLED='true'}=process.env;
const S=['S','M','L','XL','XXL'];
// Sample catalogue: replace with real products. Prices in rupees.
const P=[['AU01','Orbit Club Tee',1299,'Cosmos',['Cobalt','Black'],90],['AU02','Bloom Loud Tee',1599,'Bloom',['Butter','Lilac'],70],['AU03','Evolve Stack Tee',1799,'Signal',['Black','Pink'],95],['AU04','Dream Waves Tee',1499,'Cosmos',['Lilac','Cobalt'],60],['AU05','Spark Theory Tee',1699,'Signal',['Pink','Butter'],80],['AU06','Celestial Web Tee',1899,'Signature',['Navy'],99],['AU07','Not AI Tee',1799,'Signature',['Sky Blue'],97],['AU08','Break The Rules Tee',1899,'Signature',['Cream'],98],['AU09','Love Of My Life Tee',1699,'Signature',['Sky Blue'],96],['AU10','Auren Racer Tee',1499,'Signal',['Black','Cream'],75],['AU11','Auren Sunset Tee',1599,'Cosmos',['Cream','Navy'],72],['AU12','Auren Checker Tee',1499,'Bloom',['Lilac','Black'],68]]
.map(([id,name,price,collection,colors,sold],i)=>({id,name,price,collection,colors,sold,added:i,desc:'Oversized fit, dropped shoulders, original AUREN graphic.',stock:Object.fromEntries(S.map(s=>[s,s==='XXL'&&i%2?0:10]))}));
let db={orders:[],subs:[],stock:{}};
try{db=JSON.parse(fs.readFileSync('data.json'))}catch(e){if(e.code!=='ENOENT')throw e}
P.forEach(p=>p.stock=db.stock[p.id]??=p.stock);
const save=()=>fs.writeFileSync('data.json',JSON.stringify(db,null,1));
const fail=m=>{throw Object.assign(Error(m),{user:true})};
function quote(items,code){
 if(!Array.isArray(items)||!items.length)fail('Your bag is empty.');
 const used={};
 const lines=items.map(({id,size,color,qty})=>{
  const p=P.find(p=>p.id===id);
  if(!p||!S.includes(size)||!p.colors.includes(color)||!Number.isInteger(qty)||qty<1)fail('Invalid item in bag.');
  const k=id+size;used[k]=(used[k]||0)+qty;
  if(used[k]>p.stock[size])fail(`Only ${p.stock[size]} left of ${p.name}, size ${size}.`);
  return{id,name:p.name,size,color,qty,price:p.price}});
 const subtotal=lines.reduce((a,l)=>a+l.price*l.qty,0);
 const c=String(code||'').trim().toUpperCase();
 if(c&&c!=='AUREN10')fail('That discount code is not valid.');
 const discount=c?Math.round(subtotal*.1):0,shipping=subtotal-discount>=1999?0:99;
 return{lines,subtotal,discount,shipping,total:subtotal-discount+shipping}}
const take=o=>o.lines.forEach(l=>P.find(p=>p.id===l.id).stock[l.size]-=l.qty);
const api={
 'GET /api/products':()=>({products:P,online:!!(KEY&&SECRET),cod:COD_ENABLED==='true'}),
 'POST /api/quote':b=>quote(b.items,b.code),
 'POST /api/subscribe':b=>{const e=String(b.email).trim().toLowerCase();if(!/^\S+@\S+\.\S+$/.test(e))fail('Enter a valid email.');if(!db.subs.includes(e)){db.subs.push(e);save()}return{ok:true}},
 'POST /api/order':async b=>{
  const q=quote(b.items,b.code),c=b.customer||{};
  const rules={name:/.{2}/,mobile:/^[6-9]\d{9}$/,email:/^\S+@\S+\.\S+$/,address:/.{5}/,city:/.{2}/,state:/.{2}/,pin:/^[1-9]\d{5}$/};
  const customer={};
  for(const[k,r]of Object.entries(rules)){const v=String(c[k]||'').trim();if(!r.test(v))fail('Check the '+k+' field.');customer[k]=v}
  const o={id:'AUR-'+crypto.randomBytes(4).toString('hex').toUpperCase(),created:new Date().toISOString(),customer,...q,method:b.method};
  if(b.method==='cod'&&COD_ENABLED==='true'){o.status='placed_cod';take(o)}
  else if(b.method==='online'&&KEY&&SECRET){
   const r=await fetch('https://api.razorpay.com/v1/orders',{method:'POST',headers:{authorization:'Basic '+Buffer.from(KEY+':'+SECRET).toString('base64'),'content-type':'application/json'},body:JSON.stringify({amount:q.total*100,currency:'INR',receipt:o.id})});
   if(!r.ok)fail('Payment could not start. Try again.');
   o.rzp=(await r.json()).id;o.status='awaiting_payment'}
  else fail('That payment method is unavailable.');
  db.orders.push(o);save();
  return{id:o.id,total:o.total,status:o.status,rzp:o.rzp,key:o.rzp&&KEY}},
 'POST /api/verify':b=>{
  const o=db.orders.find(o=>o.rzp&&o.rzp===b.razorpay_order_id);
  if(!o||!SECRET)fail('Order not found.');
  const want=crypto.createHmac('sha256',SECRET).update(o.rzp+'|'+b.razorpay_payment_id).digest('hex');
  const got=String(b.razorpay_signature);
  if(got.length!==want.length||!crypto.timingSafeEqual(Buffer.from(got),Buffer.from(want)))fail('Payment verification failed.');
  if(o.status==='awaiting_payment'){o.status='paid';o.payment=b.razorpay_payment_id;take(o);save()}
  return{id:o.id,total:o.total,status:o.status}}};
http.createServer(async(req,res)=>{
 const send=(code,body,type='application/json')=>{res.writeHead(code,{'content-type':type});res.end(body)};
 const path=req.url.split('?')[0],h=api[req.method+' '+path];
 if(/^\/img\/[\w-]+\.jpg$/.test(path))return fs.readFile(__dirname+'/public'+path,(e,d)=>e?send(404,'{}'):send(200,d,'image/jpeg'));
 if(!h)return path==='/'?send(200,fs.readFileSync(__dirname+'/public/index.html'),'text/html; charset=utf-8'):send(404,'{}');
 try{let raw='';for await(const c of req){raw+=c;if(raw.length>1e4)return send(413,'{}')}
  send(200,JSON.stringify(await h(raw?JSON.parse(raw):{})))}
 catch(e){if(!e.user)console.error(e);send(400,JSON.stringify({error:e.user?e.message:'Something went wrong.'}))}
}).listen(PORT,()=>console.log('AUREN on http://localhost:'+PORT));
