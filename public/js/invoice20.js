// Render the invoice locally so customer addresses in any browser font survive the PDF download.
(()=>{
  document.querySelector('#printDoc').onclick=()=>window.print();
  const button=document.querySelector('#downloadDoc');
  if(!button)return;
  function download(){
    const canvas=document.createElement('canvas');
    canvas.width=1240;canvas.height=1754;
    const c=canvas.getContext('2d'),pages=[];
    let y;
    function save(){pages.push(atob(canvas.toDataURL('image/jpeg',0.95).split(',')[1]))}
    function start(){
      c.fillStyle='white';c.fillRect(0,0,1240,1754);
      c.fillStyle='#101b54';c.font='bold 42px Georgia';c.fillText('VELVIQSTONE',80,108);
      c.font='24px Arial';c.fillText('Invoice   /   '+button.dataset.file,760,105,395);
      c.fillStyle='#c19438';c.fillRect(80,142,1080,3);y=202;
    }
    function words(s,width){
      const lines=[];let line='';
      if(s.includes('\n'))return s.split(/\n+/).flatMap(part=>words(part,width));
      for(const word of s.trim().split(/\s+/)){
        if(line && c.measureText(line+' '+word).width>width){lines.push(line);line=''}
        if(line)line+=' ';
        for(const ch of word){if(c.measureText(line+ch).width>width){lines.push(line);line=''}line+=ch}
      }return [...lines,line];
    }
    function row(values,widths,bold=false){
      const font=(bold?'bold ':'')+'25px Arial';
      c.font=font;
      const cells=values.map((v,i)=>words(v,widths[i]-16));
      const n=Math.max(...cells.map(x=>x.length));
      if(y+36*n+18>1650&&n<38){save();start()}
      for(let j=0;j<n;j++){
        if(y>1650){save();start()}
        c.fillStyle=bold?'#101b54':'#282c39';c.font=font;
        let x=80;cells.forEach((lines,i)=>{c.fillText(lines[j]||'',x,y);x+=widths[i]});y+=36;
      }
      c.fillStyle='#e9e4da';c.fillRect(80,y-14,1080,1);y+=18;
    }
    start();
    const blocks=document.querySelectorAll('.top');
    row([blocks[0].querySelector('p').innerText,blocks[0].lastElementChild.innerText],[610,470],true);
    row([blocks[1].innerText],[1080]);
    document.querySelectorAll('tr').forEach(tr=>row(Array.from(tr.cells,x=>x.innerText),tr.cells.length===5?[390,205,85,190,210]:[790,290],!!tr.querySelector('th')));
    row([document.querySelector('.muted').innerText],[1080]);save();
    let pdf='%PDF-1.4\n',offsets=[0];
    function obj(s){offsets.push(pdf.length);pdf+=String(offsets.length-1)+' 0 obj\n'+s+'\nendobj\n'}
    obj('<< /Type /Catalog /Pages 2 0 R >>');
    obj('<< /Type /Pages /Count '+pages.length+' /Kids ['+pages.map((_,i)=>(3+3*i)+' 0 R').join(' ')+'] >>');
    pages.forEach((jpeg,i)=>{
      const k=3+i*3;
      obj('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Img '+(k+1)+' 0 R >> >> /Contents '+(k+2)+' 0 R >>');
      obj('<< /Type /XObject /Subtype /Image /Width 1240 /Height 1754 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+jpeg.length+' >>\nstream\n'+jpeg+'\nendstream');
      const draw='q 595 0 0 842 0 0 cm /Img Do Q';
      obj('<< /Length '+draw.length+' >>\nstream\n'+draw+'\nendstream');
    });
    const xref=pdf.length;
    pdf+='xref\n0 '+offsets.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF';
    const bytes=new Uint8Array(pdf.length);for(let i=0;i<pdf.length;i++)bytes[i]=pdf.charCodeAt(i);
    const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));a.download='Invoice-'+button.dataset.file+'.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
  }
  button.onclick=()=>{try{download()}catch{window.print()}};
  if(button.dataset.auto==='1')button.click();
})();
