// No real GitHub requests from the disposable Studio during browser tests.
globalThis.fetch=async url=>{
  if(String(url)==='https://raw.githubusercontent.com/fixture/market/main/market/index.json')
    return Response.json({schema:1,themes:[]});
  throw Error('Unexpected outbound test request');
};
