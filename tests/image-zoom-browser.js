// Test real layout in Chromium without inserting anything in the running editor.
(async () => {
  const host=document.createElement('div');
  host.className='ln-write';
  host.style.cssText='position:fixed;top:0;left:0;width:420px;height:300px;visibility:hidden;--writing-margin:12px;--writing-max:none';
  const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4FBzsmtHKsHnVNB5lVwAo2gUykfRi6QAAAABJRU5ErkJggg==';
  const photo=width=>`<span data-lon-image=":/test" class="lon-media" style="width:${width}%;--photo-fraction:${width/100}"><span class="lon-file" data-photo data-percent data-presentation="large" data-lon-attachment-ui><span class="lon-file-view"><img class="lon-file-picture" src="${png}" alt="Test"></span></span></span>`;
  host.innerHTML=`<div class="lon-editor"><div class="lon-page-scroll"><div class="lon-page"><div class="lon-rich"><p>${photo(100)}</p><details open><summary>Outer</summary><div><p>${photo(100)}</p><details open><summary>Inner</summary><div><p>${photo(50)}</p></div></details></div></details></div></div></div></div>`;
  document.querySelector('#lots-app').append(host);
  try {
    await Promise.all([...host.querySelectorAll('img')].map(img=>img.decode()));
    const measure=z=>{
      host.style.setProperty('--note-zoom',String(z));
      return Array.from(host.querySelectorAll('img'),img=>{
        const {width,height}=img.getBoundingClientRect();
        if (Math.abs(width-height)>1) throw Error('Photo aspect ratio changed');
        return width;
      });
    };
    const base=measure(1);
    const frame=host.querySelector('details').getBoundingClientRect().width;
    for (const z of [1.5,0.75,2,1]) {
      const section=host.querySelector('details');
      section.open=false;
      measure(z);
      section.open=true;
      const sizes=measure(z);
      if (Math.abs(section.getBoundingClientRect().width-frame)>2)
        throw Error('Zoom changed the section frame at '+[z,frame,section.getBoundingClientRect().width,base,sizes,section.parentElement.clientWidth,section.closest('.lon-page').clientWidth]);
      if (sizes.some((n,i)=>!n || Math.abs(n-z*base[i])>3))
        throw Error('Image widths at '+z+'×: '+sizes+'; original widths '+base);
    }
    return 'PASS Image zoom and reset inside and outside nested sections';
  } finally {host.remove();}
})()
