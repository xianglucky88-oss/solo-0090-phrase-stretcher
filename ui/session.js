export function createSession(name,audio,backup=null) { return {name,audio,backup,result:null,repair:null,patch:null}; }
export function withResult(session,result) { return {...session,result}; }
export function withBackup(session,backup,backupName) { return {...session,backup,backupName}; }
export function withPatch(session,patch) { return {...session,patch}; }
