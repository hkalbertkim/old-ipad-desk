/* Dayline Light supplementary navigation and calendar rendering. ES5 for iOS 9. */
(function () {
 'use strict';
 function $(id){return document.getElementById(id);}
 function show(id,value){var e=$(id);if(!e)return;e.className=e.className.replace(/\s*hidden\b/g,'')+(value?'':' hidden');}
 function openPage(name){show('dl-today',name==='today');show('dl-allapps',name==='apps');if(name==='today')renderToday(window.MPDeskCalendar);}
 function tapShortcut(id){var e=document.querySelector('#app-list [data-app="'+id+'"]');if(e && !e.disabled)e.click();}
 function getText(obj,key){return obj && typeof obj[key]==='string' ? obj[key] : '';}
 var shortcuts=document.querySelectorAll('[data-shortcut]'),backs=document.querySelectorAll('[data-dl-back]'),i;
 for(i=0;i<shortcuts.length;i++)shortcuts[i].addEventListener('click',function(){tapShortcut(this.getAttribute('data-shortcut'));});
 for(i=0;i<backs.length;i++)backs[i].addEventListener('click',function(){openPage('');});
 $('dl-apps-open').addEventListener('click',function(){openPage('apps');});
 $('dl-today-open').addEventListener('click',function(){openPage('today');});
 document.querySelector('.dl-track-detail').addEventListener('click',function(){ $('music-choose').click(); });
 $('dl-app-search').addEventListener('input',function(){
    var q=this.value.toLowerCase(),els=document.querySelectorAll('#app-list [data-app]'),j;
    for(j=0;j<els.length;j++)els[j].style.display=els[j].textContent.toLowerCase().indexOf(q)>=0?'':'none';
 });
 function pad(n){return n<10?'0'+n:String(n);}
 function fmt(sec){var d=new Date((sec+32400)*1000);return pad(d.getUTCHours())+':'+pad(d.getUTCMinutes());}
 function renderToday(calendar){
    var list=$('dl-today-list'),items=calendar && calendar.upcomingEvents||[],selected=[],now=Date.now()/1000,localDay=Math.floor((now+32400)/86400),j,event,el,time,copy,name,detail;
    while(list.firstChild)list.removeChild(list.firstChild);
    if(calendar && calendar.permission==='granted'){
      for(j=0;j<items.length;j++){
         event=items[j];
         if(event && typeof event.start==='number' && event.start>=now-3600 && Math.floor((event.start+32400)/86400)===localDay && selected.length<12)selected.push(event);
      }
      selected.sort(function(a,b){return a.start-b.start;});
      for(j=0;j<selected.length;j++){
         event=selected[j];el=document.createElement('div');el.className='dl-event-item'+(j===0?' next':'');
         time=document.createElement('time');time.textContent=event.allDay?'All day':fmt(event.start);
         copy=document.createElement('div');name=document.createElement('strong');name.textContent=getText(event,'title')||'Untitled event';
         detail=document.createElement('span');detail.textContent=getText(event,'location')||'Calendar event';
         copy.appendChild(name);copy.appendChild(detail);el.appendChild(time);el.appendChild(copy);list.appendChild(el);
      }
    }
    if(!selected.length){
       var p=document.createElement('p');p.textContent=calendar && calendar.permission==='granted'?'No more events today.':'Waiting for MP Calendar permission.';list.appendChild(p);
    }
 }
 window.MPDeskRefreshToday=renderToday;
 if(window.MPDeskCalendar)renderToday(window.MPDeskCalendar);
 document.addEventListener('keydown',function(e){if(e.keyCode===27)openPage('');});
 /* Expose the existing library dialog from the music detail chevron; app.js already owns #music-choose. */
 $('dl-today-open').setAttribute('title','See upcoming events on MP');
 /* Keep browser status passive: the page polls data but does not reload or flash. */
}());