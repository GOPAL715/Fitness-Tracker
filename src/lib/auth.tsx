import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { authError, login as apiLogin, loginWithGoogle as apiGoogleLogin, logout as apiLogout, me, register as apiRegister, type AuthSession, type AuthUser } from "./api/auth";
import { getAccessToken, setUnauthorizedHandler } from "./api/client";
type AuthState = { session: AuthSession | null; user: AuthUser | null; loading: boolean; signIn: (email: string, password: string) => Promise<{ error: string | null }>; signUp: (email: string, password: string) => Promise<{ error: string | null }>; signInWithGoogleCode: (code: string, redirectUri: string) => Promise<{ error: string | null }>; signOut: () => Promise<void> };
const AuthContext = createContext<AuthState | null>(null);
export function AuthProvider({ children }: { children: ReactNode }) {
 const [session,setSession]=useState<AuthSession|null>(null); const [loading,setLoading]=useState(true);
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
 const signIn=(email:string,password:string)=>result(()=>apiLogin(email,password)); const signUp=(email:string,password:string)=>result(()=>apiRegister(email,password));
 const signInWithGoogleCode=(code:string,redirectUri:string)=>result(()=>apiGoogleLogin(code,redirectUri));
 async function signOut(){await apiLogout();setSession(null)} return <AuthContext.Provider value={{session,user:session?.user??null,loading,signIn,signUp,signInWithGoogleCode,signOut}}>{children}</AuthContext.Provider>;
}
export function useAuth():AuthState{const ctx=useContext(AuthContext);if(!ctx)throw new Error("useAuth must be used inside AuthProvider");return ctx}

