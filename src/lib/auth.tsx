import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { authError, login as apiLogin, loginTotp as apiLoginTotp, loginWithGoogle as apiGoogleLogin, logout as apiLogout, me, register as apiRegister, revokeAllSessions as apiRevokeAllSessions, type AuthSession, type AuthUser } from "./api/auth";
import { getAccessToken, setUnauthorizedHandler } from "./api/client";
type AuthState = { session: AuthSession | null; user: AuthUser | null; loading: boolean; totpPending: boolean; signIn: (email: string, password: string) => Promise<{ error: string | null; requiresTotp?: boolean }>; signUp: (email: string, password: string) => Promise<{ error: string | null }>; signInWithGoogleCode: (code: string, redirectUri: string) => Promise<{ error: string | null }>; signInWithTotp: (code: string) => Promise<{ error: string | null }>; cancelTotp: () => void; signOut: () => Promise<void>; signOutEverywhere: () => Promise<void> };
const AuthContext = createContext<AuthState | null>(null);
export function AuthProvider({ children }: { children: ReactNode }) {
 const [session,setSession]=useState<AuthSession|null>(null); const [loading,setLoading]=useState(true); const [totpTempToken,setTotpTempToken]=useState<string|null>(null);
 useEffect(()=>{
  let active=true; setUnauthorizedHandler(()=>{if(active)setSession(null)});
  // Only probe /auth/me when a token is actually stored. A tokenless call can never authenticate,
  // so firing it on every cold load produced a guaranteed-failing request (and two console errors
  // under React StrictMode) purely to learn there was no session. Without a token we are already
  // signed out, so settle immediately.
  if(!getAccessToken()){setLoading(false);return()=>{active=false;setUnauthorizedHandler(()=>{})}}
  me().then(user=>{if(active)setSession({accessToken:"",user})}).catch(()=>{if(active)setSession(null)}).finally(()=>{if(active)setLoading(false)});
  return()=>{active=false;setUnauthorizedHandler(()=>{})}
 },[]);
 async function result(action:()=>Promise<AuthSession>){try{setSession(await action());return{error:null}}catch(e){return{error:authError(e)}}}
 async function signIn(email:string,password:string):Promise<{error:string|null;requiresTotp?:boolean}>{
   try{const outcome=await apiLogin(email,password);
     if("requiresTotp" in outcome){setTotpTempToken(outcome.tempToken);return{error:null,requiresTotp:true}}
     setSession(outcome);return{error:null};
   }catch(e){return{error:authError(e)}}
 }
 const signUp=(email:string,password:string)=>result(()=>apiRegister(email,password));
 const signInWithGoogleCode=(code:string,redirectUri:string)=>result(()=>apiGoogleLogin(code,redirectUri));
 async function signInWithTotp(code:string):Promise<{error:string|null}>{
   if(!totpTempToken)return{error:"Your sign-in session expired. Sign in again."};
   try{setSession(await apiLoginTotp(totpTempToken,code));setTotpTempToken(null);return{error:null}}
   catch{return{error:"That authentication code is not correct. Try again."}}
 }
 function cancelTotp(){setTotpTempToken(null)}
 async function signOut(){setTotpTempToken(null);await apiLogout();setSession(null)}
  async function signOutEverywhere(){
    setTotpTempToken(null);
    try{await apiRevokeAllSessions()}catch{/* The server may already consider this session dead; local sign-out below is what matters. */}
    try{await apiLogout()}catch{/* logout() clears stored tokens in its finally even when the call fails */}
    setSession(null);
  }
  return <AuthContext.Provider value={{session,user:session?.user??null,loading,totpPending:totpTempToken!=null,signIn,signUp,signInWithGoogleCode,signInWithTotp,cancelTotp,signOut,signOutEverywhere}}>{children}</AuthContext.Provider>;
}
export function useAuth():AuthState{const ctx=useContext(AuthContext);if(!ctx)throw new Error("useAuth must be used inside AuthProvider");return ctx}

