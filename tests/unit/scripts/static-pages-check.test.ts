import { describe, expect, it } from 'vitest';
import { authContextModuleIds, AUTH_CONTEXT_MARKER, sessionLeaks } from '../../../scripts/static-pages-check';

const BODY = `let a="__convexAuthJWT",b="${AUTH_CONTEXT_MARKER}";`;

describe('auth context module ids', () => {
  it('reads webpack chunk ids', () => {
    const chunk = `(self.webpackChunk_N_=self.webpackChunk_N_||[]).push([[123],{4:(e,t,n)=>{x()},98614:(e,t,n)=>{${BODY}},7:function(e){}}]);`;
    expect(authContextModuleIds(chunk)).toEqual(['98614']);
  });

  it('reads Turbopack production ids', () => {
    const chunk = `(globalThis.TURBOPACK||(globalThis.TURBOPACK=[])).push(["object"==typeof document?document.currentScript:void 0,51234,e=>{"use strict";e.s([])},77777,(e,t)=>{"use strict";${BODY}}]);`;
    expect(authContextModuleIds(chunk)).toEqual(['77777']);
  });

  it('reads Turbopack ids that name the module', () => {
    const id = '"[project]/node_modules/@convex-dev/auth/dist/react/client.js [app-client] (ecmascript)"';
    const chunk = `(globalThis.TURBOPACK=globalThis.TURBOPACK||[]).push([document.currentScript,${id},((__turbopack_context__)=>{"use strict";${BODY}})]);`;
    expect(authContextModuleIds(chunk)).toEqual([
      '[project]/node_modules/@convex-dev/auth/dist/react/client.js [app-client] (ecmascript)',
    ]);
  });

  it('lists each copy, so two module ids for the context show up as two', () => {
    const chunk = `(self.webpackChunk_N_=self.webpackChunk_N_||[]).push([[1],{11:(e)=>{${BODY}},22:(e)=>{${BODY}}}]);`;
    expect(authContextModuleIds(chunk)).toEqual(['11', '22']);
  });

  it('finds nothing in a chunk without the context', () => {
    expect(authContextModuleIds('(self.webpackChunk_N_=[]).push([[1],{1:(e)=>{}}]);')).toEqual([]);
  });
});

describe('session leaks in a page served to everyone', () => {
  it('flags a token, Convex Auth server state and a real refresh token', () => {
    expect(sessionLeaks('x eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1c2VyIn0.sig')).toEqual(['a JWT']);
    expect(sessionLeaks('{"_state":{"token":null},"_timeFetched":1}')).toEqual(['Convex Auth server state']);
    expect(sessionLeaks('{"refreshToken":"r-123"}')).toEqual(['a refresh token field']);
  });

  it('accepts the pre-paint script, which names the storage keys only', () => {
    expect(sessionLeaks('localStorage.getItem("__convexAuthJWT_httpsgoodparrot40convexcloud")')).toEqual([]);
  });
});
