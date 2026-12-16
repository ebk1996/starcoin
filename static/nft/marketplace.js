const API="https://api.starcoin.trade/api/v1/nft";
const $=s=>document.querySelector(s);
let signer=null,walletAddress=null;
const artwork=[
["Orbit","01-orbit.png","The beginning of the NOVA universe."],
["Cloudhaven","02-cloudhaven.png","A home for ideas in the cloud."],
["Relay","03-relay.png","Connection across the ecosystem."],
["Obsidian","04-obsidian.png","Strength, security, and permanence."],
["Persona","05-persona.png","Identity in a digital world."],
["Ledger","06-ledger.png","The record of every possibility."],
["Proof","07-proof.png","Trust through verification."],
["Foundry","08-foundry.png","Where new ideas take shape."],
["Launchpad","09-launchpad.png","The beginning of every journey."],
["Syntax","10-syntax.png","The language of creation."],
["Sentinel","11-sentinel.png","A guardian for the ecosystem."],
["Prism","12-prism.png","A different perspective."],
["Atlas","13-atlas.png","A map of connected possibilities."],
["Common","14-common.png","A place to come together."],
["BidWorld","15-bidworld.png","A marketplace without borders."],
["Gather","16-gather.png","A community brought together."]
].map((x,i)=>({name:x[0],file:x[1],description:x[2],number:i+1}));
let allItems=[...artwork];
function esc(v){return String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function render(){
 const q=$("#search").value.trim().toLowerCase();
 let list=allItems.filter(x=>(x.name+" "+x.description).toLowerCase().includes(q));
 if($("#sort").value==="az")list.sort((a,b)=>a.name.localeCompare(b.name));
 if($("#sort").value==="za")list.sort((a,b)=>b.name.localeCompare(a.name));
 $("#count").textContent=`${list.length} ARTWORKS`;
 $("#items").innerHTML=list.map(x=>{
  const index=allItems.indexOf(x);
  const src=x.image||(x.file?"/public/nft/artwork/"+x.file:"");
  const media=src
   ? `<img loading="lazy" src="${esc(src)}" alt="${esc(x.name)} artwork">`
   : `<div class="card-art-placeholder" role="img" aria-label="${esc(x.name)} artwork">NOVA</div>`;
  const label=x.number
   ? `GENESIS · #${String(x.number).padStart(3,"0")}`
   : "COMMUNITY COLLECTIBLE";
  return `<article class="card" data-item-index="${index}">${media}<div class="card-info"><small>${label}</small><h3>${esc(x.name)}</h3><p>${esc(x.description)}</p></div></article>`;
 }).join("")||'<p class="muted">No collectibles match your search.</p>';
}
async function api(path,opts={}){
 const r=await fetch(API+path,{credentials:"include",...opts,headers:{"Content-Type":"application/json",...(opts.headers||{})}});
 const d=await r.json().catch(()=>({}));
 if(!r.ok)throw Error(d.error||`API request failed (${r.status})`);
 return d;
}
async function connect(){
 if(!window.ethereum)throw Error("No compatible wallet found. Install MetaMask or use a wallet-enabled browser.");
 if(!window.ethers)throw Error("Wallet library is still loading. Try again in a moment.");
 const provider=new ethers.BrowserProvider(window.ethereum);
 signer=await provider.getSigner();
 walletAddress=await signer.getAddress();
 $("#wallet-title").textContent="Wallet connected";
 $("#wallet-status").textContent=walletAddress;
 $("#connect").textContent=walletAddress.slice(0,6)+"…"+walletAddress.slice(-4);
 $("#wallet-connect").textContent="Connected";
 try{
  const challenge=await api("/wallet/challenge",{method:"POST",body:JSON.stringify({address:walletAddress})});
  const signature=await signer.signMessage(challenge.message);
  await api("/wallet/verify",{method:"POST",body:JSON.stringify({...challenge,signature})});
  $("#wallet-status").textContent="Wallet linked and verified: "+walletAddress;
 }catch(e){
  $("#wallet-status").textContent="Wallet connected, but account linking needs attention: "+e.message;
 }
}
async function loadListings(){
 try{
  const d=await api("/items");
  if(Array.isArray(d.items)){
   for(const item of d.items){
    const existing=allItems.find(x=>x.name.toLowerCase()===String(item.title||"").toLowerCase());
    if(!existing)allItems.push({name:item.title||"Community collectible",description:item.description||"Community-created NOVA collectible.",file:null,image:item.image_url,number:null,tokenId:item.token_id});
   }
   render();
  }
 }catch(e){console.info("Live listings unavailable; showing the original 16-artwork collection.",e.message)}
}
$("#items").addEventListener("click",e=>{
 const card=e.target.closest(".card");if(!card)return;
 const index=Number(card.dataset.itemIndex);
 const item=Number.isInteger(index)?allItems[index]:null;
 if(!item)return;
 const image=item.image||(item.file?"/public/nft/artwork/"+item.file:"");
 $("#detail-image").hidden=!image;
 if(image)$("#detail-image").src=image;
 $("#detail-title").textContent=item.name;
 $("#detail-description").textContent=item.description;
 $("#detail-modal").classList.add("open");
 $("#detail-modal").setAttribute("aria-hidden","false");
});
$("#modal-close").onclick=()=>{$("#detail-modal").classList.remove("open");$("#detail-modal").setAttribute("aria-hidden","true")};
$("#detail-modal").addEventListener("click",e=>{if(e.target.id==="detail-modal")$("#modal-close").click()});
$("#connect").onclick=()=>connect().catch(e=>$("#wallet-status").textContent=e.message);
$("#wallet-connect").onclick=()=>$("#connect").click();
$("#search").oninput=render;$("#sort").onchange=render;
$("#create-form").onsubmit=async e=>{
 e.preventDefault();const status=$("#create-status");status.textContent="Checking wallet and account…";
 try{
  if(!walletAddress)await connect();
  if(!walletAddress)throw Error("Connect your wallet first.");
  const f=new FormData(e.currentTarget);
  const d=await api("/items",{method:"POST",body:JSON.stringify({
   title:f.get("title"),description:f.get("description"),
   image_url:f.get("image_url"),royalty_bps:Number(f.get("royalty"))
  })});
  status.textContent="Draft created: "+(d.item?.token_key||"created")+". Minting is not performed by draft creation.";
  e.currentTarget.reset();
 }catch(err){status.textContent=err.message}
};
$("#menu").onclick=()=>document.querySelector(".sidebar").classList.toggle("open");
document.querySelectorAll(".sidebar .nav").forEach(a=>a.addEventListener("click",()=>document.querySelector(".sidebar").classList.remove("open")));
render();loadListings();
