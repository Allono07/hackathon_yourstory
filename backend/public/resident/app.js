import * as L from 'leaflet';
import { maplibreGL } from 'https://unpkg.com/@maplibre/maplibre-gl-leaflet@0.1.4/dist/leaflet-maplibre-gl.mjs';
import { initResidentAi } from './aiAssistant.js';
import {
  NOTIF_FILTER_ALL,
  countUnreadNotifications,
  createNotificationStorage,
  describeTodayStatus,
  filterByCategoryTab,
  filterVisibleNotifications,
  formatNotificationTimestamp,
  getCategoryLabel,
  getDeliveryStatusLabel,
  mapRequestsToFallbackNotifications,
  mergeNotifications,
} from './notificationsCore.js';

'use strict';
const $ = id => document.getElementById(id);
let residentAi = null;
let session = null;
try {
  session = JSON.parse(localStorage.getItem('residentSession') || sessionStorage.getItem('residentSession'));
  if (session) { localStorage.setItem('residentSession', JSON.stringify(session)); sessionStorage.removeItem('residentSession'); }
} catch {}
let profile = null, point = null, socket = null, refreshFlight = null, resendAt = 0;
const maps = {}, markers = {}, vehicles = new Map();
let messageTimer;
let webPushFeatureEnabled=false, supportWhatsapp='';
let liveRiderRadiusMeters=3000;
const residentConfigReady=fetch('/api/public/config',{signal:AbortSignal.timeout(10000)}).then(response=>response.ok?response.json():{}).then(config=>{
  webPushFeatureEnabled=config.webPush?.enabled===true;
  renderVehicles();
  supportWhatsapp=(config.supportWhatsapp||'').replace(/\D/g,'');
  const support=$('supportButton');
  if(support&&supportWhatsapp){support.href=`https://wa.me/${supportWhatsapp}?text=${encodeURIComponent('Hi, I need help with TrashBuddy.')}`;support.target='_blank';support.rel='noopener noreferrer';support.removeAttribute('aria-disabled');support.classList.remove('is-unavailable');}
  else if(support){support.href='#support';support.setAttribute('aria-disabled','true');support.classList.add('is-unavailable');}
  if(!webPushFeatureEnabled&&'serviceWorker' in navigator){navigator.serviceWorker.getRegistration('/resident-fcm/').then(registration=>registration?.unregister()).catch(()=>{});}
  syncWebPush();
  if($('profilePushCard'))$('profilePushCard').hidden=!profile||!webPushFeatureEnabled;
  if(webPushFeatureEnabled&&session&&profile)loadWebPush();
}).catch(()=>{});
function message(text = '') {
  clearTimeout(messageTimer);
  $('message').textContent = text;
  if (text) messageTimer = setTimeout(() => { $('message').textContent = ''; }, 4500);
}
function remember(value) { session = value; try { if (value) localStorage.setItem('residentSession', JSON.stringify(value)); else localStorage.removeItem('residentSession'); } catch {} try { sessionStorage.removeItem('residentSession'); } catch {} }
async function raw(path, body, token, method='POST') {
  const response = await fetch(path, {method, headers:{'Content-Type':'application/json', ...(token ? {Authorization:`Bearer ${token}`} : {})}, ...(body !== undefined ? {body:JSON.stringify(body)} : {}), signal:AbortSignal.timeout(25000)});
  let data = {}; try { data = await response.json(); } catch {}
  if (!response.ok) throw Object.assign(new Error(data.message || data.msg || data.error || `Request failed (${response.status})`), {status:response.status});
  return data;
}
async function refresh() {
  if (!session?.refresh_token) {remember(null);show('login');throw new Error('Please sign in again.');}
  return refreshFlight ||= raw('/auth/v1/token?grant_type=refresh_token',{refresh_token:session.refresh_token}).then(data => {remember(data);return data;}).catch(error => {if ([400,401].includes(error.status)) {remember(null); show('login');} throw error;}).finally(() => refreshFlight = null);
}
async function api(path, body, method='POST') {
  if (!session) throw new Error('Please sign in again.');
  if (session.expires_at && session.expires_at * 1000 < Date.now()+30000) await refresh();
  try {return await raw(path,body,session.access_token,method);} catch(error) {
    if (error.status !== 401) throw error;
    await refresh(); return raw(path,body,session.access_token,method);
  }
}
async function busy(element, action) {
  if (element.dataset.busy) return;
  element.dataset.busy='1';
  const buttons = element.matches('button,input') ? [element] : [...element.querySelectorAll('button,input')];
  buttons.forEach(b => b.disabled=true); message('');
  try {await action();} catch(error) {message(error.name === 'TimeoutError' ? 'Connection timed out. Please retry.' : error.message);}
  finally {buttons.forEach(b=>b.disabled=false); delete element.dataset.busy;}
}
function show(page) {
  $('app').dataset.page=page;
  for (const [id,target] of [['dashboardNav','home'],['trackingNav','live'],['notificationsNav','notifications'],['aiNav','ai'],['reportsNav','reports'],['accountNav','profile']]) {
    $(id).disabled=!profile && target!=='profile';
    if(target===page) $(id).setAttribute('aria-current','page'); else $(id).removeAttribute('aria-current');
  }
  if(page !== 'live') {socket?.disconnect(); socket=null;}
  if(page !== 'ai') {residentAi?.stop(false);}
  ['startup','login','home','profile','live','notifications','ai','reports'].forEach(id => $(id).hidden=id!==page);
  $('profileNav').hidden=!profile || page!=='home';
  $('settingsBack').hidden=!profile || page==='home' || page==='login';
  $('headerNotifsBtn').hidden=!profile || page==='login' || page==='startup';
  $('headerNotifsBtn').setAttribute('aria-pressed', String(page==='notifications'));
  $('headerAiBtn').hidden=!profile || page==='login' || page==='startup';
  $('headerAiBtn').setAttribute('aria-pressed', String(page==='ai'));
  message();
  $('headerLogout').hidden=!session || page==='login' || page==='startup';
  $('app').classList.toggle('signed-in',!['login','startup'].includes(page));
  $('profileCallsCard').hidden=!profile;
  $('profilePushCard').hidden=!profile||!webPushFeatureEnabled;
  syncCalls();
  syncWebPush();
  if(page==='profile') {
    $('profileMain').hidden=!profile;
    $('locationEditor').hidden=!!profile;
    $('profilePhoneCard').hidden=!profile?.phoneNumber;
    $('profilePhone').textContent=profile?.phoneNumber || '';
    $('profileAddressSummary').textContent=profile?[profile.address,profile.street,profile.lane,profile.locality,profile.pincode].filter(Boolean).join(', ') || 'Add your collection point details.':'Add your collection point details.';
    for (const field of $('profileForm').elements) if(field.name) field.value=profile?.[field.name] || '';
    point=profile && profile.latitude!=null ? [profile.latitude,profile.longitude] : null;

  }
  window.scrollTo(0,0);
  requestAnimationFrame(() => {
    if(page==='home') { map('homeMap',[profile.latitude,profile.longitude]); refreshUnreadBadge({queryRemote:!notifData}); }
    if(page==='profile'&&!$('locationEditor').hidden) map('editMap',point,true);
    if(page==='live') {map('liveMap',[profile.latitude,profile.longitude]); connect();}
    if(page==='notifications') loadNotificationCenter();
    if(page==='ai') residentAi?.refreshMapSize();
    if(page==='reports') loadReports();
  });
}
function showLocationEditor(open=true){
  $('profileMain').hidden=open;
  $('locationEditor').hidden=!open;
  if(open){
    for(const field of $('profileForm').elements)if(field.name)field.value=profile?.[field.name]||'';
    point=profile&&profile.latitude!=null?[profile.latitude,profile.longitude]:null;
    requestAnimationFrame(()=>map('editMap',point,true));
  }
  window.scrollTo(0,0);
}
function map(id, location, editable=false) {
  if(!maps[id]) {
    maps[id]=L.map(id,{zoomSnap:0.5}).setView(location || [12.9716,77.5946], location?14.5:12);
    maplibreGL({style:'https://tiles.openfreemap.org/styles/positron'}).addTo(maps[id]);
    maps[id].attributionControl.setPrefix(false);
    if(editable) maps[id].on('click',event=>{point=[event.latlng.lat,event.latlng.lng];map(id,point,true);});
  }
  maps[id].invalidateSize();
  if(location) {
    maps[id].setView(location,14.5);
    if(markers[id]) markers[id].setLatLng(location); else markers[id]=L.marker(location).addTo(maps[id]);
  } else if(markers[id]) {markers[id].remove();delete markers[id];}
}
function renderHome() {
  if(webPushFeatureEnabled)loadWebPush();
  $('greeting').textContent=`Welcome ${profile.name.trim().split(/\s+/)[0]}`;
  $('address').textContent=[profile.address,profile.street,profile.locality,profile.pincode].filter(Boolean).join(', ');
  $('calls').checked=profile.webCallsEnabled===true;
  show('home');
}
async function loadProfile() {profile=(await api('/api/me',undefined,'GET')).data; if(profile) { renderHome(); refreshUnreadBadge({queryRemote:true}); } else show('profile');}
function phone() {return '+91'+$('phone').value.trim();}
let resendTimer=null;
const otpAttemptKey='residentOtpAttempt',otpClientKey='residentOtpClientId';
function otpClientId(){let id=localStorage.getItem(otpClientKey);if(!id){id=crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),value=>value.toString(16).padStart(2,'0')).join('');localStorage.setItem(otpClientKey,id);}return id;}
function saveOtpAttempt(value){try{if(value)localStorage.setItem(otpAttemptKey,JSON.stringify(value));else localStorage.removeItem(otpAttemptKey);}catch{}}
function startResendCooldown(seconds=180){
  resendAt=Date.now()+Math.max(0,seconds)*1000;
  clearInterval(resendTimer);
  const button=$('resend');
  const update=()=>{const remaining=Math.max(0,Math.ceil((resendAt-Date.now())/1000));button.disabled=remaining>0;button.textContent=remaining?`Request new code · ${Math.floor(remaining/60)}:${String(remaining%60).padStart(2,'0')}`:'Request new code';if(!remaining)clearInterval(resendTimer);};
  update();resendTimer=setInterval(update,1000);
}
async function requestResidentOtp(){const data=await raw('/auth/v1/otp',{phone:phone(),clientType:'resident_web',clientId:otpClientId()});const expiresAt=Date.now()+(Number(data.expiresInSeconds)||180)*1000;saveOtpAttempt({phone:phone(),challengeId:data.challengeId||null,expiresAt});startResendCooldown(data.resendAvailableInSeconds??data.expiresInSeconds??180);$('phoneForm').hidden=true;$('otpForm').hidden=false;$('otp').focus();if(data.reused)message('Your code is still active. Enter the code already sent to your phone.');return data;}
$('phoneForm').onsubmit=event=>{event.preventDefault();busy($('phoneForm'),requestResidentOtp);};
$('otpForm').onsubmit=event=>{event.preventDefault();const form=$('otpForm');if(form.dataset.busy)return;form.dataset.busy='1';const buttons=[...form.querySelectorAll('button,input')];buttons.forEach(button=>button.disabled=true);$('loginProgress').hidden=false;$('login').setAttribute('aria-busy','true');message('');(async()=>{try{const saved=JSON.parse(localStorage.getItem(otpAttemptKey)||'{}');remember(await raw('/auth/v1/verify',{phone:phone(),token:$('otp').value.trim(),type:'sms',clientId:otpClientId(),...(saved.challengeId?{challengeId:saved.challengeId}:{})}));saveOtpAttempt(null);await loadProfile();}catch(error){message(error.name==='TimeoutError'?'Connection timed out. Please retry.':error.message);}finally{delete form.dataset.busy;buttons.forEach(button=>button.disabled=false);$('loginProgress').hidden=true;$('login').removeAttribute('aria-busy');}})();};
$('changeNumber').onclick=()=>{$('phoneForm').hidden=false;$('otpForm').hidden=true;$('otp').value='';saveOtpAttempt(null);clearInterval(resendTimer);resendAt=0;message();};
$('resend').onclick=()=>busy($('resend'),async()=>{if(Date.now()<resendAt) throw new Error(`The current code is still active for ${Math.ceil((resendAt-Date.now())/1000)} seconds.`);await requestResidentOtp();message('A new code is ready.');});
async function restoreResidentOtp(){
  if(session)return;
  let attempt;try{attempt=JSON.parse(localStorage.getItem(otpAttemptKey)||'null');}catch{}
  if(!attempt?.phone||Date.parse(attempt.expiresAt)<=Date.now()){saveOtpAttempt(null);return;}
  const digits=attempt.phone.replace(/^\+91/,'');if(!/^\d{10}$/.test(digits))return;
  $('phone').value=digits;
  try{
    const status=await raw('/auth/v1/otp/status',{phone:attempt.phone,clientId:otpClientId()});
    if(status.active){attempt.challengeId=status.challengeId;attempt.expiresAt=Date.now()+status.expiresInSeconds*1000;saveOtpAttempt(attempt);}
  }catch{}
  if(Date.parse(attempt.expiresAt)>Date.now()){
    $('phoneForm').hidden=true;$('otpForm').hidden=false;
    startResendCooldown(Math.max(0,Math.ceil((Date.parse(attempt.expiresAt)-Date.now())/1000)));
  }else saveOtpAttempt(null);
}
restoreResidentOtp();
$('profileNav').onclick=$('address').onclick=()=>show('profile');
document.querySelector('.brand').onclick=event=>{event.preventDefault();if(profile)renderHome();else show(session?'profile':'login');};
$('settingsBack').onclick=()=>renderHome();
$('editLocation').onclick=()=>showLocationEditor(true);
$('locationBack').onclick=()=>showLocationEditor(false);
$('liveButton').onclick=()=>show('live');
$('profileForm').onsubmit=async event=>{
  event.preventDefault();
  const form=$('profileForm'),button=$('saveProfile');
  if(form.dataset.busy)return;
  if(!point){message('Tap the map to choose your home first.');return;}
  form.dataset.busy='1';form.setAttribute('aria-busy','true');
  const controls=[...form.querySelectorAll('button,input')];controls.forEach(control=>control.disabled=true);
  button.querySelector('span').textContent='Saving details…';button.querySelector('.button-spinner').hidden=false;
  try{
    const body=Object.fromEntries([...form.elements].filter(field=>field.name).map(field=>[field.name,field.value.trim()]));
    body.latitude=point[0];body.longitude=point[1];
    profile=(await api('/api/me/profile',body,profile?'PATCH':'POST')).data;
    $('profilePhoneCard').hidden=!profile.phoneNumber;$('profilePhone').textContent=profile.phoneNumber||'';
    $('profileAddressSummary').textContent=[profile.address,profile.street,profile.lane,profile.locality,profile.pincode].filter(Boolean).join(', ');
    showLocationEditor(false);message('Details saved.');
  }catch(error){message(error.name==='TimeoutError'?'Connection timed out. Please retry.':error.message);}
  finally{
    controls.forEach(control=>control.disabled=false);delete form.dataset.busy;form.removeAttribute('aria-busy');
    button.querySelector('span').textContent='Save details';button.querySelector('.button-spinner').hidden=true;
  }
};
$('locate').onclick=()=>busy($('locate'),async()=>{
  const loading=$('locationLoading'), mapWrap=$('locationMapWrap');
  if(!navigator.geolocation) throw new Error('Location is not supported. Tap your home on the map.');
  loading.hidden=false;mapWrap.setAttribute('aria-busy','true');
  try {
    const position=await new Promise((resolve,reject)=>navigator.geolocation.getCurrentPosition(resolve,reject,{enableHighAccuracy:true,timeout:20000,maximumAge:0}));
    point=[position.coords.latitude,position.coords.longitude];
    map('editMap',point,true);
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  } finally {
    loading.hidden=true;mapWrap.removeAttribute('aria-busy');
  }
});
let callsDesired=null,callsWriteFlight=null,callsSaving=false;
function syncCalls(){for(const id of ['calls','profileCalls']){const input=$(id),label=input.closest('.alert-icon-toggle')||input.closest('.toggle');input.checked=profile?.webCallsEnabled===true;input.disabled=false;if(label){label.classList.toggle('is-loading',callsSaving);label.setAttribute('aria-busy',String(callsSaving));}}}
function saveCalls(event){
  callsDesired=event.target.checked;
  profile={...profile,webCallsEnabled:callsDesired};
  syncCalls();
  if(!callsWriteFlight)callsWriteFlight=flushCallPreferenceWrites();
}
async function flushCallPreferenceWrites(){
  callsSaving=true;syncCalls();
  while(callsDesired!==null){
    const enabled=callsDesired;callsDesired=null;
    try{
      const result=await api('/api/me/web-calls',{enabled},'PUT');
      if(callsDesired===null){profile=result.data;syncCalls();message('Call preference saved.');}
    }catch(error){
      if(callsDesired===null){profile={...profile,webCallsEnabled:!enabled};syncCalls();message(error.message);}
    }
  }
  callsWriteFlight=null;
  callsSaving=false;syncCalls();
}
$('calls').onchange=$('profileCalls').onchange=saveCalls;
let callPreferenceRefresh = null;
async function refreshCallPreference() {
  if (!session || !profile || document.hidden || callPreferenceRefresh) return callPreferenceRefresh;
  callPreferenceRefresh = api('/api/me',undefined,'GET').then(result => {
    if (result.data && callsDesired===null && !callsWriteFlight) { profile = result.data; syncCalls(); }
  }).catch(() => {}).finally(() => { callPreferenceRefresh = null; });
  return callPreferenceRefresh;
}
window.addEventListener('focus', refreshCallPreference);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshCallPreference(); });
setInterval(refreshCallPreference, 20000);
let webPushEnabled=false, webPushSaving=false, webPushLoading=false, webPushDesired=null, webPushWriteFlight=null, firebaseWebConfig=null, firebaseSdkLoad=null;
let webPushLoadFlight=null;
let browserInstallationId=localStorage.getItem('residentBrowserInstallationId');
if(!browserInstallationId){browserInstallationId=crypto.randomUUID();localStorage.setItem('residentBrowserInstallationId',browserInstallationId);}
function webPushCacheKey(){return `residentWebPush:${profile?.id||'unknown'}:${browserInstallationId}`;}
function syncWebPush(){
  document.querySelector('.alert-controls')?.classList.toggle('single-control',!webPushFeatureEnabled);
  const homeLabel=$('webPushHome').closest('.alert-icon-toggle');
  homeLabel.hidden=!webPushFeatureEnabled;
  $('profilePushCard').hidden=!profile||!webPushFeatureEnabled;
  if(!webPushFeatureEnabled)return;
  const supported='Notification' in window && 'serviceWorker' in navigator;
  for(const id of ['webPushHome','webPushProfile']){
    const input=$(id),label=input.closest('.alert-icon-toggle')||input.closest('.toggle');
    input.checked=webPushEnabled;input.disabled=webPushLoading||!supported;
    if(label){label.classList.toggle('is-loading',webPushLoading||webPushSaving);label.setAttribute('aria-busy',String(webPushLoading||webPushSaving));}
  }
}
function loadWebPush(){
  if(!webPushFeatureEnabled)return Promise.resolve();
  if(!session||!profile)return Promise.resolve();
  if(webPushLoadFlight)return webPushLoadFlight;
  webPushLoadFlight=(async()=>{
    const cached=localStorage.getItem(webPushCacheKey());
    if(cached==='true'||cached==='false')webPushEnabled=cached==='true';
    webPushLoading=true;syncWebPush();
    try{
      const response=await api(`/api/me/web-push?installationId=${encodeURIComponent(browserInstallationId)}`,undefined,'GET');
      webPushEnabled=response.enabled===true;
      localStorage.setItem(webPushCacheKey(),String(webPushEnabled));
      webPushLoading=false;syncWebPush();
      // Firebase tokens can rotate. Keep an already-enabled browser registration
      // current when the resident returns, without asking for permission again.
      if(webPushEnabled&&'Notification' in window&&Notification.permission==='granted'&&!webPushSaving){
        try{
          const {messaging,vapidKey}=await getFirebaseMessaging();
          const registration=await firebaseServiceWorkerRegistration();
          const token=await messaging.getToken({vapidKey,serviceWorkerRegistration:registration});
          if(token&&webPushEnabled&&!webPushSaving&&webPushDesired===null)
            await api('/api/me/web-push',{installationId:browserInstallationId,enabled:true,fcmToken:token},'PUT');
        }catch(error){console.warn('Could not refresh browser push registration',error);}
      }
    }
    catch(error){console.warn('Could not load browser notification preference',error);}
    finally{webPushLoading=false;syncWebPush();}
  })().finally(()=>{webPushLoadFlight=null;});
  return webPushLoadFlight;
}
async function getFirebaseWebConfig(){
  if(!firebaseWebConfig){
    const response=await fetch('/api/public/config',{signal:AbortSignal.timeout(10000)});
    if(!response.ok)throw new Error('Could not load notification settings.');
    const config=await response.json();
    if(config.webPush?.enabled!==true)throw new Error('Browser notifications are disabled by the service.');
    const firebase=config.firebaseWeb||{};
    const vapidKey=config.webPush?.vapidPublicKey;
    if(!firebase.apiKey||!firebase.projectId||!firebase.messagingSenderId||!firebase.appId||!vapidKey)throw new Error('Browser notifications are not configured on the server yet.');
    firebaseWebConfig={firebase,vapidKey};
  }
  return firebaseWebConfig;
}
function loadFirebaseScript(src){return new Promise((resolve,reject)=>{const script=document.createElement('script');script.src=src;script.onload=resolve;script.onerror=()=>reject(new Error('Could not load Firebase notifications.'));document.head.append(script);});}
async function firebaseServiceWorkerRegistration(){
  const registration=await navigator.serviceWorker.register('/resident-fcm/firebase-messaging-sw.js',{scope:'/resident-fcm/'});
  if(registration.active)return registration;
  const worker=registration.installing||registration.waiting;
  if(!worker)return registration;
  await new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>reject(new Error('Notification service is taking too long to start. Please retry.')),12000);
    const check=()=>{if(worker.state==='activated'){clearTimeout(timeout);resolve();}else if(worker.state==='redundant'){clearTimeout(timeout);reject(new Error('Notification service could not start. Please retry.'));}};
    worker.addEventListener('statechange',check);check();
  });
  return registration;
}
async function getFirebaseMessaging(){
  if(!firebaseSdkLoad)firebaseSdkLoad=(async()=>{
    await loadFirebaseScript('https://www.gstatic.com/firebasejs/13.1.0/firebase-app-compat.js');
    await loadFirebaseScript('https://www.gstatic.com/firebasejs/13.1.0/firebase-messaging-compat.js');
    const {firebase,vapidKey}=await getFirebaseWebConfig();
    if(!window.firebase)throw new Error('Firebase notification SDK did not start.');
    for(const [key,value] of Object.entries(firebase))if(value==null)delete firebase[key];
    const app=window.firebase.apps.length?window.firebase.app():window.firebase.initializeApp(firebase);
    const messaging=window.firebase.messaging(app);
    messaging.onMessage(async payload=>{
      const note=payload.notification||payload.data||{};
      recordIncomingPush({...(payload.data||{}),title:note.title||'',body:note.body||''});
      if(Notification.permission==='granted'&&note.title){
        try {
          const registration=await firebaseServiceWorkerRegistration();
          await registration.showNotification(note.title,{body:note.body||'',icon:'/resident/icons/icon-192.png',badge:'/resident/icons/icon-192.png',tag:payload.data?.type||'trashbuddy-alert'});
        } catch(error) { console.warn('Could not display foreground web push notification',error); }
      }
    });
    return {messaging,vapidKey};
  })().catch(error=>{firebaseSdkLoad=null;throw error;});
  return firebaseSdkLoad;
}
function saveWebPush(event){
  webPushEnabled=event.target.checked;webPushDesired=webPushEnabled;syncWebPush();
  message(webPushEnabled?'Enabling browser alerts…':'Turning off browser alerts…');
  if(!webPushWriteFlight)webPushWriteFlight=flushWebPushWrites();
}
async function flushWebPushWrites(){
  while(webPushDesired!==null){
    const enabled=webPushDesired;webPushDesired=null;webPushSaving=true;syncWebPush();
    try{
      let token=null;
      if(enabled){
        if(!('Notification' in window)||!('serviceWorker' in navigator))throw new Error('This browser does not support web notifications.');
        let permission=Notification.permission;
        if(permission==='default')permission=await Notification.requestPermission();
        if(permission!=='granted')throw new Error('Allow notifications for this site in your browser settings, then try again.');
        const {messaging,vapidKey}=await getFirebaseMessaging();
        const registration=await firebaseServiceWorkerRegistration();
        token=await messaging.getToken({vapidKey,serviceWorkerRegistration:registration});
        if(!token)throw new Error('The browser did not provide a notification registration.');
      }
      await api('/api/me/web-push',{installationId:browserInstallationId,enabled,fcmToken:token},'PUT');
      localStorage.setItem(webPushCacheKey(),String(enabled));
      if(webPushDesired===null)webPushEnabled=enabled;
      if(!enabled&&window.firebase?.apps?.length){try{await window.firebase.messaging().deleteToken();}catch(error){console.warn('Browser push was disabled on the server; local cleanup will retry later.',error);}}
      if(webPushDesired===null)message(enabled?'Browser alerts enabled.':'Browser alerts turned off.');
    }catch(error){
      if(webPushDesired===null){webPushEnabled=localStorage.getItem(webPushCacheKey())==='true';message(error.name==='TimeoutError'?'Connection timed out. Please retry.':error.message);}
    }finally{webPushSaving=false;syncWebPush();}
  }
  webPushWriteFlight=null;
}
$('webPushHome').onchange=$('webPushProfile').onchange=saveWebPush;
let logoutPending=false;
const logoutDialog=$('logoutDialog');
$('logout').onclick=()=>{
  if(logoutDialog.open)return;
  $('logoutError').textContent='';
  logoutDialog.showModal();
  $('cancelLogout').focus();
};
$('cancelLogout').onclick=()=>{if(!logoutPending)logoutDialog.close();};
logoutDialog.addEventListener('cancel',event=>{if(logoutPending)event.preventDefault();});
$('confirmLogout').onclick=async()=>{
  if(logoutPending)return;
  logoutPending=true;
  $('logoutError').textContent='';
  $('cancelLogout').disabled=$('confirmLogout').disabled=true;
  $('logoutProgress').hidden=false;
  logoutDialog.setAttribute('aria-busy','true');
  try{
    await residentAi?.stop(false);
    await api('/auth/v1/logout',{});
    remember(null);profile=null;notifData=null;updateUnreadBadges(0);$('otp').value='';
    $('phoneForm').hidden=false;$('otpForm').hidden=true;
    logoutDialog.close();show('login');$('phone').focus();
  }catch(error){
    $('logoutError').textContent=error.message || 'Could not sign out. Please retry.';
  }finally{
    logoutPending=false;
    $('cancelLogout').disabled=$('confirmLogout').disabled=false;
    $('logoutProgress').hidden=true;
    logoutDialog.removeAttribute('aria-busy');
  }
};
$('recenter').onclick=()=>maps.liveMap.setView([profile.latitude,profile.longitude],15);
function renderVehicles() {
  const mapView=maps.liveMap;
  if(!mapView)return;
  if(markers.riders) markers.riders.forEach(marker=>marker.remove());markers.riders=[];
  $('riders').replaceChildren();
  let visibleCount=0;
  for(const rider of vehicles.values()) {
    const pos=[rider.latitude,rider.longitude];
    const distance=mapView.distance([profile.latitude,profile.longitude],pos);
    if(distance>liveRiderRadiusMeters)continue;
    visibleCount++;
    const distanceLabel=distance<1000?`${Math.round(distance)} m`:`${(distance/1000).toFixed(1)} km`;
    const marker=L.marker(pos,{icon:L.divIcon({className:'',html:'<span class="live-truck-marker" aria-hidden="true"><img src="/resident/images/auto.webp" alt=""></span>',iconSize:[48,48],iconAnchor:[24,24]})}).addTo(mapView);
    const popup=document.createElement('div');popup.className='rider-popup';
    const popupLabel=document.createElement('span');popupLabel.textContent='Rider ID';
    const popupId=document.createElement('strong');popupId.textContent=String(rider.driverId);
    const popupDistance=document.createElement('span');popupDistance.textContent=`${distanceLabel} from your collection point`;
    popup.append(popupLabel,popupId,popupDistance);
    marker.bindPopup(popup,{closeButton:true,autoPan:true});
    markers.riders.push(marker);

    const button=document.createElement('button');button.type='button';button.className='secondary rider';
    const icon=document.createElement('span');icon.className='rider-row-icon';icon.setAttribute('aria-hidden','true');
    const vehicleImage=document.createElement('img');vehicleImage.src='/resident/images/auto.webp';vehicleImage.alt='';icon.append(vehicleImage);
    const details=document.createElement('span');details.className='rider-row-details';
    const riderId=document.createElement('strong');riderId.textContent=`Rider ${rider.driverId}`;
    const distanceText=document.createElement('span');distanceText.className='rider-distance';distanceText.textContent=`${distanceLabel} from your collection point`;
    details.append(riderId,distanceText);button.append(icon,details);
    button.onclick=()=>{mapView.setView(pos,16);marker.openPopup();};
    $('riders').append(button);
  }
  if(!visibleCount){
    const radiusLabel=liveRiderRadiusMeters>=1000?`${Number((liveRiderRadiusMeters/1000).toFixed(1))} km`:`${Math.round(liveRiderRadiusMeters)} m`;
    $('riders').textContent=vehicles.size?`No active collection vehicles within ${radiusLabel}.`:'No active collection vehicles nearby.';
  }
}
function update(data) {if(!data || !data.driverId)return;if(data.status!=='active')vehicles.delete(String(data.driverId));else if(Number.isFinite(data.latitude)&&Number.isFinite(data.longitude))vehicles.set(String(data.driverId),data);}
async function connect() {
  try {
    if(session.expires_at*1000<Date.now()+30000)await refresh();
    if($('live').hidden)return;
    socket?.disconnect();vehicles.clear();renderVehicles();
    socket=io({transports:['websocket'],auth:{token:session.access_token}});
    socket.on('connect',()=>{$('connection').textContent='● Live updates connected';});
    socket.on('disconnect',()=>{$('connection').textContent='Reconnecting…';vehicles.clear();renderVehicles();});
    socket.on('connect_error',()=>{$('connection').textContent='Could not connect. Go back and reopen live tracking to retry.';});
    socket.on('driverState',data=>{if(Array.isArray(data)){vehicles.clear();data.forEach(update);}else update(data);renderVehicles();});
    socket.on('locationUpdate',data=>{update(data);renderVehicles();});
    socket.on('driverOffline',data=>{vehicles.delete(String(data.driverId));renderVehicles();});
    socket.on('trackingError',()=>{$('connection').textContent='Tracking is temporarily unavailable.';});
  } catch(error){message(error.message);}
}
setInterval(()=>{if(session && !$('live').hidden && session.expires_at*1000<Date.now()+60000)refresh().then(connect).catch(error=>message(error.message));},30000);
window.addEventListener('pagehide',()=>{socket?.disconnect();residentAi?.stop(false);});
window.addEventListener('pageshow',()=>{if(session && !$('live').hidden) connect();});
function formatReportCategory(value){
  return String(value||'MISSED_COLLECTION').toLowerCase().replaceAll('_',' ').replace(/\b\w/g,ch=>ch.toUpperCase());
}
function formatReportStatus(value){
  return String(value||'open').toLowerCase().replaceAll('_',' ');
}

const notifStorage = createNotificationStorage(() => profile?.id);
let notifFilter = NOTIF_FILTER_ALL;
let notifData = null;
let selectedDetailItem = null;

function notifGlyph(type) {
  switch (type) {
    case 'waste_collection_completed': return '✓';
    case 'waste_admin_broadcast': return '📢';
    case 'waste_route_issue': return '⚠';
    case 'automated_call': return '☎';
    case 'service_request_update': return '📋';
    default: return '🚚';
  }
}

function updateUnreadBadges(count) {
  const safeCount = Math.max(0, Number(count) || 0);
  const label = safeCount > 99 ? '99+' : String(safeCount);
  for (const id of ['headerNotifsBadge', 'navNotifsBadge', 'homeNotifsBadge']) {
    const el = $(id);
    if (!el) continue;
    el.textContent = label;
    el.hidden = safeCount <= 0;
  }
  const headerBtn = $('headerNotifsBtn');
  if (headerBtn) {
    headerBtn.setAttribute('aria-label', safeCount > 0 ? `Notifications, ${safeCount} unread` : 'Notifications');
  }
}

async function fetchNotificationCenterData() {
  const localItems = notifStorage.readLocalHistory();
  const prefs = notifStorage.readPrefs();
  try {
    const res = await api('/api/me/notifications', undefined, 'GET');
    const data = res?.data || {};
    const remoteItems = Array.isArray(data.notifications) ? data.notifications : [];
    const visible = filterVisibleNotifications(mergeNotifications(remoteItems, localItems), prefs);
    return { status: data.status || {}, notifications: visible };
  } catch (error) {
    if (error.status !== 404) throw error;
    const [vehicleRes, etaRes, reqRes] = await Promise.allSettled([
      api('/api/ai/resident/vehicle-status', undefined, 'GET'),
      api('/api/ai/resident/eta', undefined, 'GET'),
      api('/api/ai/resident/requests', undefined, 'GET'),
    ]);
    const v = vehicleRes.status === 'fulfilled' ? (vehicleRes.value?.data || {}) : {};
    const e = etaRes.status === 'fulfilled' ? (etaRes.value?.data || {}) : {};
    const reqs = reqRes.status === 'fulfilled' && Array.isArray(reqRes.value?.data) ? reqRes.value.data : [];
    const fallbackItems = mapRequestsToFallbackNotifications(reqs);
    const visible = filterVisibleNotifications(mergeNotifications(fallbackItems, localItems), prefs);
    return {
      status: {
        assigned: v.assigned === true,
        riderName: v.vehicle?.riderName || '',
        vehicleNumber: v.vehicle?.vehicleNumber || '',
        vehicleStatus: v.status || 'unassigned',
        fresh: v.fresh === true,
        distanceMeters: v.distanceMeters ?? null,
        estimatedMinutes: Number.isFinite(e.estimatedMinutes) ? Math.round(e.estimatedMinutes) : null,
        arrivalWindowLabel: e.historicalWindow?.label || null,
        activeRequestsCount: reqs.filter((r) => ['open', 'acknowledged', 'in_progress'].includes(String(r.status || '').toLowerCase())).length,
      },
      notifications: visible,
    };
  }
}

async function refreshUnreadBadge({ queryRemote = false } = {}) {
  if (!session || !profile) { updateUnreadBadges(0); return; }
  try {
    const prefs = notifStorage.readPrefs();
    let items;
    if (queryRemote) {
      const res = await fetchNotificationCenterData();
      notifData = res;
      items = res.notifications;
    } else {
      items = filterVisibleNotifications(notifStorage.readLocalHistory(), prefs);
    }
    updateUnreadBadges(countUnreadNotifications(items, prefs.lastSeenMs));
  } catch {}
}

function recordIncomingPush(payload) {
  if (!payload || (!payload.title && !payload.type)) return;
  notifStorage.recordIncoming(payload);
  if (!$('notifications').hidden) {
    loadNotificationCenter({ keepExisting: true });
  } else {
    const prefs = notifStorage.readPrefs();
    const visible = filterVisibleNotifications(notifStorage.readLocalHistory(), prefs);
    updateUnreadBadges(countUnreadNotifications(visible, prefs.lastSeenMs));
  }
}

if ('BroadcastChannel' in window) {
  try {
    const notifChannel = new BroadcastChannel('trashbuddy-notifications');
    notifChannel.addEventListener('message', (event) => recordIncomingPush(event.data));
  } catch {}
}

function renderNotifsStatus(status = {}) {
  const card = $('notifsStatusCard');
  if (!card) return;
  const info = describeTodayStatus(status);
  card.dataset.tone = info.tone;
  const iconEl = $('notifsStatusIcon');
  iconEl.textContent = info.tone === 'collected' ? '✓' : info.tone === 'issue' ? '⚠' : info.tone === 'scheduled' ? '🕒' : '🚚';
  $('notifsStatusHeadline').textContent = info.headline;
  const rowsEl = $('notifsStatusRows');
  rowsEl.replaceChildren();
  const rows = [];
  const assignedParts = [status.vehicleNumber, status.riderName].filter(Boolean);
  if (assignedParts.length) rows.push(`Assigned: ${assignedParts.join(' • ')}`);
  if (status.fresh && status.distanceMeters != null) rows.push(`Distance: ${Math.round(status.distanceMeters)} m away`);
  if (status.arrivalWindowLabel) rows.push(`Typical window: ${status.arrivalWindowLabel}`);
  if (status.routeIssueToday?.note) rows.push(`Issue note: ${status.routeIssueToday.note}`);
  rowsEl.hidden = rows.length === 0;
  for (const text of rows) {
    const span = document.createElement('span');
    span.textContent = text;
    rowsEl.append(span);
  }
  const active = Number(status.activeRequestsCount) || 0;
  $('notifsReportsBtn').textContent = active > 0 ? `My reports (${active} active)` : 'My reports';
  card.hidden = false;
}

function renderNotificationsList() {
  const list = $('notifsList');
  const empty = $('notifsEmpty');
  const clearBtn = $('notifsClearBtn');
  const all = notifData?.notifications || [];
  clearBtn.hidden = all.length === 0;
  const filtered = filterByCategoryTab(all, notifFilter);
  list.replaceChildren();
  empty.hidden = filtered.length > 0;

  for (const item of filtered) {
    const li = document.createElement('li');
    li.className = 'card notif-card';

    const mainBtn = document.createElement('button');
    mainBtn.type = 'button';
    mainBtn.className = 'notif-card-main';
    mainBtn.addEventListener('click', () => openNotifDetail(item));

    const glyph = document.createElement('span');
    glyph.className = 'notif-card-glyph';
    glyph.setAttribute('aria-hidden', 'true');
    glyph.textContent = notifGlyph(item.type);

    const body = document.createElement('span');
    body.className = 'notif-card-body';

    const badges = document.createElement('span');
    badges.className = 'notif-card-badges';
    const catPill = document.createElement('span');
    catPill.className = 'status-pill is-acknowledged';
    catPill.textContent = getCategoryLabel(item.type);
    const statusPill = document.createElement('span');
    statusPill.className = 'status-pill';
    statusPill.textContent = getDeliveryStatusLabel(item.deliveryStatus);
    badges.append(catPill, statusPill);
    const ts = formatNotificationTimestamp(item.createdAt);
    if (ts) {
      const timeSpan = document.createElement('span');
      timeSpan.className = 'notif-card-time';
      timeSpan.textContent = ts;
      badges.append(timeSpan);
    }

    const titleEl = document.createElement('strong');
    titleEl.className = 'notif-card-title';
    titleEl.textContent = item.title;
    body.append(badges, titleEl);

    if (item.body) {
      const textEl = document.createElement('p');
      textEl.className = 'notif-card-text';
      textEl.textContent = item.body;
      body.append(textEl);
    }
    if (item.street) {
      const streetEl = document.createElement('span');
      streetEl.className = 'notif-card-street';
      streetEl.textContent = `📍 ${item.street}`;
      body.append(streetEl);
    }

    mainBtn.append(glyph, body);

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'notif-remove-btn';
    removeBtn.setAttribute('aria-label', `Remove notification: ${item.title}`);
    removeBtn.textContent = '×';
    removeBtn.addEventListener('click', () => removeSingleNotification(item));

    li.append(mainBtn, removeBtn);
    list.append(li);
  }
}

function openNotifDetail(item) {
  selectedDetailItem = item;
  $('notifDetailCategory').textContent = getCategoryLabel(item.type);
  $('notifDetailStatus').textContent = `Status: ${getDeliveryStatusLabel(item.deliveryStatus)}`;
  $('notifDetailTitle').textContent = item.title;
  const streetEl = $('notifDetailStreet');
  streetEl.textContent = item.street ? `Location: ${item.street}` : '';
  streetEl.hidden = !item.street;
  $('notifDetailBody').textContent = item.body || 'No additional details.';
  const reasonEl = $('notifDetailReason');
  const showReason = Boolean(item.reason && item.reason !== item.body);
  reasonEl.textContent = showReason ? `Note: ${item.reason}` : '';
  reasonEl.hidden = !showReason;
  const timeEl = $('notifDetailTime');
  const fullTs = formatNotificationTimestamp(item.createdAt, { full: true });
  timeEl.textContent = fullTs ? `Received: ${fullTs}` : '';
  timeEl.hidden = !fullTs;
  const dlg = $('notifDetailDialog');
  if (!dlg.open) dlg.showModal();
}

function removeSingleNotification(item) {
  notifStorage.removeItem(item);
  if (notifData) {
    notifData = {
      ...notifData,
      notifications: notifData.notifications.filter((n) => n.id !== item.id),
    };
  }
  renderNotificationsList();
  refreshUnreadBadge();
}

async function loadNotificationCenter({ keepExisting = false } = {}) {
  const loading = $('notifsLoading'), errBox = $('notifsError'), list = $('notifsList'), empty = $('notifsEmpty');
  errBox.hidden = true;
  if (!keepExisting || !notifData) {
    loading.hidden = false;
    empty.hidden = true;
    list.replaceChildren();
    $('notifsStatusCard').hidden = true;
  }
  try {
    notifData = await fetchNotificationCenterData();
    notifStorage.markAllRead(notifData.notifications);
    updateUnreadBadges(0);
    renderNotifsStatus(notifData.status);
    renderNotificationsList();
  } catch (error) {
    $('notifsErrorText').textContent = error.message || 'Could not load notifications.';
    errBox.hidden = false;
  } finally {
    loading.hidden = true;
  }
}

function enableClosedByFallback(dialog) {
  if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;
  const outside = (e) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  dialog.addEventListener('pointerdown', (e) => { pressedOutside = outside(e); });
  dialog.addEventListener('pointerup', (e) => { if (pressedOutside && outside(e)) dialog.close(); });
}
enableClosedByFallback($('notifDetailDialog'));
enableClosedByFallback($('clearNotifsDialog'));

const notifTabsList = [...document.querySelectorAll('#notifsTabs button[role="tab"]')];
function selectNotifTab(tab) {
  notifFilter = tab.dataset.filter || NOTIF_FILTER_ALL;
  for (const t of notifTabsList) {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
  }
  $('notifsList').setAttribute('aria-labelledby', tab.id);
  tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  renderNotificationsList();
}
notifTabsList.forEach((tab, idx) => {
  tab.addEventListener('click', () => selectNotifTab(tab));
  tab.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      const next = notifTabsList[(idx + 1) % notifTabsList.length];
      next.focus();
      selectNotifTab(next);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const prev = notifTabsList[(idx - 1 + notifTabsList.length) % notifTabsList.length];
      prev.focus();
      selectNotifTab(prev);
    }
  });
});

$('notifDetailRemove').onclick = () => {
  const item = selectedDetailItem;
  $('notifDetailDialog').close();
  if (item) removeSingleNotification(item);
};
$('notifDetailDialog').addEventListener('close', () => {
  $('notifDetailDialog').returnValue = '';
  selectedDetailItem = null;
});
$('notifsClearBtn').onclick = () => {
  if (!notifData?.notifications?.length) return;
  const dlg = $('clearNotifsDialog');
  if (!dlg.open) dlg.showModal();
};
$('confirmClearNotifs').onclick = () => {
  if (notifData?.notifications) {
    notifStorage.clearAll(notifData.notifications);
    notifData = { ...notifData, notifications: [] };
  }
  $('clearNotifsDialog').close();
  renderNotificationsList();
  updateUnreadBadges(0);
};
$('clearNotifsDialog').addEventListener('close', () => {
  $('clearNotifsDialog').returnValue = '';
});
async function loadReports(){
  const list=$('reportsList'),loading=$('reportsLoading'),errBox=$('reportsError'),empty=$('reportsEmpty');
  loading.hidden=false;errBox.hidden=true;empty.hidden=true;list.replaceChildren();
  try{
    const response=await api('/api/ai/resident/requests',undefined,'GET');
    const items=Array.isArray(response.data)?response.data:[];
    if(!items.length){empty.hidden=false;return;}
    for(const item of items){
      const card=document.createElement('article');card.className='card report-card';
      const top=document.createElement('div');top.className='report-card-top';
      const title=document.createElement('strong');title.textContent=formatReportCategory(item.category);
      const badges=document.createElement('div');badges.className='report-badges';
      if(item.severity){
        const sev=String(item.severity).toLowerCase();
        const sevPill=document.createElement('span');
        sevPill.className=`severity-pill is-${sev}`;
        sevPill.textContent=sev;
        badges.append(sevPill);
      }
      const pill=document.createElement('span');
      const normalizedStatus=String(item.status||'open').toLowerCase();
      pill.className=`status-pill is-${normalizedStatus}`;
      pill.textContent=formatReportStatus(normalizedStatus);
      badges.append(pill);
      top.append(title,badges);
      const desc=document.createElement('p');desc.textContent=item.description||'No description provided.';
      const meta=document.createElement('div');meta.className='report-card-meta';
      const place=[item.street_name,item.locality].filter(Boolean).join(', ');
      if(place){const span=document.createElement('span');span.textContent=place;meta.append(span);}
      if(item.duplicate_of){const span=document.createElement('span');span.textContent='Linked to nearby open report';meta.append(span);}
      if(item.created_at){
        const when=new Date(item.created_at);
        if(!Number.isNaN(when.getTime())){const span=document.createElement('span');span.textContent=when.toLocaleString();meta.append(span);}
      }
      card.append(top,desc);
      if(item.photo_url && /^https?:\/\//i.test(item.photo_url)){
        const img=document.createElement('img');img.className='report-photo';img.src=item.photo_url;img.alt='Submitted issue photo';img.loading='lazy';
        card.append(img);
      }
      card.append(meta);
      if(item.resolution_note){
        const note=document.createElement('div');note.className='report-resolution';
        note.textContent=`Update: ${item.resolution_note}`;
        card.append(note);
      }
      list.append(card);
    }
  }catch(error){
    $('reportsErrorText').textContent=error.message||'Could not load your reports.';
    errBox.hidden=false;
  }finally{loading.hidden=true;}
}
residentAi=initResidentAi({$,api,L,maplibreGL,show,message,getProfile:()=>profile,onReportSubmitted:()=>{refreshUnreadBadge({queryRemote:true});if(!$('reports').hidden)return loadReports();}});
let restoringSession=false;
async function restoreSavedSession(){
  if(restoringSession)return;
  if(!session){show('login');return;}
  restoringSession=true;
  show('startup');
  $('startup').setAttribute('aria-busy','true');
  $('startupStatus').textContent='Fetching your account...';
  $('startupProgress').hidden=false;
  $('startupRetry').hidden=true;
  try{await loadProfile();}
  catch(error){
    if(session){
      $('startupProgress').hidden=true;
      $('startupStatus').textContent='We couldn’t reconnect to your account.';
      $('startupRetry').hidden=false;
    }
  }
  finally{restoringSession=false;$('startup').removeAttribute('aria-busy');}
}
$('startupRetry').onclick=restoreSavedSession;
restoreSavedSession();
$('supportButton').addEventListener('click',event=>{
  if(!supportWhatsapp){event.preventDefault();message('WhatsApp support contact is not configured yet.');}
});

$('homeRecenter').onclick=()=>{
  if(!maps.homeMap || !Number.isFinite(profile?.latitude) || !Number.isFinite(profile?.longitude)) {
    message('Add your collection address in Profile first.');
    return;
  }
  maps.homeMap.setView([profile.latitude,profile.longitude],15,{animate:!window.matchMedia('(prefers-reduced-motion: reduce)').matches});
};

$('headerLogout').onclick=()=>$('logout').click();
const systemTheme=window.matchMedia('(prefers-color-scheme: dark)');
let themeChoice='system';try{themeChoice=localStorage.getItem('residentTheme')||'system';}catch{}
if(!['light','dark','system'].includes(themeChoice))themeChoice='system';
function applyTheme(){document.documentElement.dataset.theme=themeChoice==='system'?(systemTheme.matches?'dark':'light'):themeChoice;}
$('theme').value=themeChoice;
$('theme').onchange=()=>{themeChoice=$('theme').value;try{localStorage.setItem('residentTheme',themeChoice);}catch{}applyTheme();};
systemTheme.addEventListener('change',applyTheme);applyTheme();

$('dashboardNav').onclick=()=>renderHome();
$('trackingNav').onclick=()=>show('live');
$('notificationsNav').onclick=()=>show('notifications');
$('aiNav').onclick=()=>show('ai');
$('reportsNav').onclick=()=>show('reports');
$('accountNav').onclick=()=>show('profile');
$('headerNotifsBtn').onclick=()=>show('notifications');
$('headerAiBtn').onclick=()=>show('ai');
$('homeAiBtn').onclick=()=>show('ai');
$('homeReportsBtn').onclick=()=>show('reports');
$('homeNotifsBtn').onclick=()=>show('notifications');
$('profileReportsBtn').onclick=()=>show('reports');
$('profileNotifsBtn').onclick=()=>show('notifications');
$('notifsReportsBtn').onclick=()=>show('reports');
$('notifsRefresh').onclick=()=>loadNotificationCenter();
$('notifsRetry').onclick=()=>loadNotificationCenter();
$('aiViewReportsBtn').onclick=()=>show('reports');
$('reportsAskAiBtn').onclick=()=>show('ai');
$('reportsRefresh').onclick=()=>loadReports();
$('reportsRetry').onclick=()=>loadReports();

let deferredInstallPrompt=null;
const installButton=$('installApp');
if ('serviceWorker' in navigator && (location.protocol==='https:' || location.hostname==='localhost')) {
  navigator.serviceWorker.register('/resident/service-worker.js',{scope:'/resident/'}).catch(error=>console.warn('Resident offline shell unavailable',error));
}
const isStandalone=()=>window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone===true;
if(!isStandalone()) installButton.hidden=false;
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();deferredInstallPrompt=event;installButton.hidden=false;});
window.addEventListener('appinstalled',()=>{deferredInstallPrompt=null;installButton.hidden=true;});
installButton.onclick=async()=>{
  if(isStandalone()){installButton.hidden=true;return;}
  if(deferredInstallPrompt){
    deferredInstallPrompt.prompt();
    const choice=await deferredInstallPrompt.userChoice;
    if(choice.outcome==='accepted') installButton.hidden=true;
    deferredInstallPrompt=null;
    return;
  }
  $('pwaHelp').showModal();
};
$('closePwaHelp').onclick=()=>$('pwaHelp').close();
