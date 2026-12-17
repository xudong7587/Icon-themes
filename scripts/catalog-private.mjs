const encoder=new TextEncoder();
const fold=text=>text.normalize('NFKC').toLowerCase().replace(/[\s._·‐‑–—-]/gu,'');

// FNV-1a 128 is only a stable local identifier, never an authorization check.
// Use the same algorithm on HTTP LANs where crypto.subtle isn't available.
export function identifier(value) {
  let hash=0x6c62272e07bb014262b821756295c58dn;
  for(const byte of encoder.encode(value))
    hash=BigInt.asUintN(128,(hash^BigInt(byte))*0x1000000000000000000013bn);
  return hash.toString(16).padStart(32,'0');
}

// Old Studio-only picks have no public key. Promote a saved key only
// when one unambiguous project now owns the original name or alias.
export function adoptedKeys(registry){
  const replacements=new Map();
  for(const [key,row] of registry){
    for(const name of [key,row.title,...(row.aliases||[])]){
      const legacy='custom-'+identifier(fold(name));
      replacements.set(legacy,replacements.has(legacy) && replacements.get(legacy)!==key?null:key);
    }
  }
  return replacements;
}
