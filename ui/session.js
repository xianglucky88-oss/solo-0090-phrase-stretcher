export function createSession(name,audio) { return {name,audio,result:null}; }
export function withResult(session,result) { return {...session,result}; }
