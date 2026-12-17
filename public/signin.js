document.querySelector('form').onsubmit=async event=>{
 event.preventDefault();const msg=document.querySelector('output');
 try{const r=await fetch('/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:document.querySelector('#username')?.value,password:document.querySelector('#password').value})});
 if(!r.ok)throw Error((await r.json()).error);location.reload()}catch(e){msg.textContent=e.message}
};
