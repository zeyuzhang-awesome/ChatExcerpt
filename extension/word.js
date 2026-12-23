// Write native WordprocessingML. No HTML import filters, remote requests or
// locale-dependent encoding detection are needed when Word opens the file.
async function makeDocx(records, notesView) {
  const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const ns = 'http://schemas.openxmlformats.org/';
  const docRel = ns+'officeDocument/2006/relationships';
  const packageRel = ns+'package/2006/relationships';
  const word = ns+'wordprocessingml/2006/main';
  const drawing = ns+'drawingml/2006/';
  const parts = {};
  const media = new Map();
  const xml = value => esc(String(value ?? '').toWellFormed()
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g,''));
  const relationships = entries => declaration+'<Relationships xmlns="'+packageRel+'">'+entries.join('')+'</Relationships>';
  const rels = [];
  function relation(type,target,external=false) {
    const id = 'rId'+(rels.length+1);
    rels.push('<Relationship Id="'+id+'" Type="'+docRel+'/'+type+'" Target="'+xml(target)+'"'+
      (external?' TargetMode="External"':'')+'/>');
    return id;
  }
  relation('styles','styles.xml');
  function run(value, options={}) {
    const text = String(value ?? '');
    if(!text) return '';
    const fmt = [];
    if(options.code) fmt.push('<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:eastAsia="Microsoft YaHei"/>');
    if(options.bold) fmt.push('<w:b/>');
    if(options.italic) fmt.push('<w:i/>');
    if(options.strike) fmt.push('<w:strike/>');
    const color = options.redText ? 'C81929' : options.link ? '00695C' : options.muted ? '485E60' : '';
    if(color) fmt.push('<w:color w:val="'+color+'"/>');
    if(options.underline || options.link) fmt.push('<w:u w:val="single"/>');
    if(options.fill) fmt.push('<w:shd w:val="clear" w:color="auto" w:fill="'+options.fill+'"/>');
    if(options.vertical) fmt.push('<w:vertAlign w:val="'+options.vertical+'"/>');
    const nodes = xml(text.replace(/\r\n?/g,'\n'))
      .replaceAll('\n','</w:t><w:br/><w:t xml:space="preserve">')
      .replaceAll('\t','</w:t><w:tab/><w:t xml:space="preserve">');
    return '<w:r><w:rPr>'+fmt.join('')+'</w:rPr><w:t xml:space="preserve">'+nodes+'</w:t></w:r>';
  }
  function paragraph(content,style='Normal') {
    return '<w:p><w:pPr><w:pStyle w:val="'+style+'"/></w:pPr>'+content+'</w:p>';
  }
  function link(address,text,options={}) {
    const url = safeSourceUrl(address);
    if(!url) return run(text,options);
    const id = relation('hyperlink',url,true);
    return '<w:hyperlink r:id="'+id+'">'+run(text || url,{...options,link:true})+'</w:hyperlink>';
  }

  let imageNumber = 0;
  async function picture(img) {
    const src = img.getAttribute('src') || '';
    const label = img.alt || tr('图片','Image');
    if(!/^data:image\/(png|gif|jpeg|jpg|webp|avif);base64,/i.test(src)) {
      return link(src,'['+label+']');
    }
    if(!media.has(src)) {
      let bitmap;
      try {
        const raw = Uint8Array.from(atob(src.slice(src.indexOf(',')+1)),c=>c.charCodeAt(0));
        bitmap = await createImageBitmap(new Blob([raw]));
        const scale = Math.min(1,1800/bitmap.width,2200/bitmap.height);
        const canvas = new OffscreenCanvas(Math.max(1,Math.round(bitmap.width*scale)),Math.max(1,Math.round(bitmap.height*scale)));
        canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
        const path = 'media/picture'+(media.size+1)+'.png';
        parts['word/'+path] = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
        const ratio = Math.min(9525,5800000/bitmap.width,7400000/bitmap.height);
        media.set(src,{id:relation('image',path), w:Math.round(bitmap.width*ratio),h:Math.round(bitmap.height*ratio)});
      } catch {
        return run('['+label+']');
      } finally { bitmap?.close(); }
    }
    const {id,w,h} = media.get(src);
    const size = ' cx="'+w+'" cy="'+h+'"';
    const number = ++imageNumber;
    return '<w:r><w:drawing><wp:inline><wp:extent'+size+'/><wp:docPr id="'+number+'" name="Image '+number+'" descr="'+xml(label)+'"/>'+
      '<a:graphic><a:graphicData uri="'+drawing+'picture"><pic:pic><pic:nvPicPr>'+
      '<pic:cNvPr id="'+number+'" name="Image '+number+'"/><pic:cNvPicPr/></pic:nvPicPr>'+
      '<pic:blipFill><a:blip r:embed="'+id+'"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>'+
      '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext'+size+'/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'+
      '</pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
  }

  function table(element,style) {
    const rows = [...element.rows];
    const columns = rows.reduce((max,row)=>Math.max(max,row.cells.length),0);
    if(!columns) return '';
    const width = Math.floor(9360/columns);
    const edges = ['top','left','bottom','right','insideH','insideV']
      .map(side=>'<w:'+side+' w:val="single" w:sz="4" w:color="CBD5DC"/>').join('');
    let result = '<w:tbl><w:tblPr><w:tblW w:w="9360" w:type="dxa"/><w:tblBorders>'+edges+
      '</w:tblBorders></w:tblPr><w:tblGrid>'+('<w:gridCol w:w="'+width+'"/>').repeat(columns)+'</w:tblGrid>';
    for(const row of rows) {
      result += '<w:tr>';
      for(let i=0;i<columns;i++) {
        const cell = row.cells[i];
        result += '<w:tc><w:tcPr><w:tcW w:w="'+width+'" w:type="dxa"/></w:tcPr>'+
          paragraph(run(cell?.textContent,{...style,bold:cell?.tagName==='TH'}))+'</w:tc>';
      }
      result += '</w:tr>';
    }
    return result+'</w:tbl><w:p/>';
  }

  async function quote(item) {
    const marks = excerptMarks.read(item);
    const style = {...marks,fill:excerptMarks.fills[marks.highlightColor]?.slice(1)};
    const saved = item.quote || {};
    const plain = saved.text || item.anchor?.exact || saved.markdown;
    const fragment = document.createElement('template');
    fragment.innerHTML = saved.html || '';
    const output = [];
    let line = '';
    function flush() {
      if(line) output.push(paragraph(line));
      line = '';
    }
    async function visit(node,fmt) {
      if(node.nodeType === Node.TEXT_NODE) {
        if(line || node.data.trim()) line += run(node.data,fmt);
        return;
      }
      if(node.nodeType!==Node.ELEMENT_NODE) return;
      const tag = node.localName.toLowerCase();
      if(/^(script|style|iframe|object|embed|svg|link|meta|button|input|textarea|select|form|noscript)$/.test(tag)) return;
      if(node.hasAttribute('data-latex')) {
        line += run(node.getAttribute('data-latex') || node.textContent,fmt);
        return;
      }
      if(tag==='br') {line += '<w:r><w:br/></w:r>'; return;}
      if(tag==='a' && !node.querySelector('img')) {
        line += link(node.getAttribute('href'),node.textContent,fmt); return;
      }
      if(tag==='img') {line += await picture(node);return;}
      if(tag==='table' && node.rows) {flush();output.push(table(node,fmt));return;}
      const block = /^(p|section|div|article|li|ol|ul|pre|h[1-6]|blockquote|tr|figure|figcaption)$/.test(tag);
      if(block) flush();
      const next = {...fmt};
      if(/^(b|strong|h[1-6]|th)$/.test(tag)) next.bold = true;
      if(tag==='i' || tag==='em') next.italic = true;
      if(tag==='s' || tag==='del') next.strike = true;
      if(tag==='code' || tag==='pre') next.code = true;
      if(tag==='u') next.underline = true;
      if(tag==='sup' || tag==='sub') next.vertical = tag==='sup'?'superscript':'subscript';
      if(tag==='li') {
        const list = node.parentElement;
        const ordered = list?.localName==='ol';
        line += run(ordered ? (list.start+[...list.children].indexOf(node))+'. ' : '• ',next);
      }
      if(tag==='pre') line += run(node.textContent,next);
      else for(const child of node.childNodes) await visit(child,next);
      if(block) flush();
    }
    for(const child of fragment.content.childNodes) await visit(child,style);
    flush();
    return output.join('') || paragraph(run(plain,style));
  }

  const body = [paragraph(run(notesView?tr('ChatGPT 组合笔记','ChatExcerpt notes'):tr('ChatGPT 摘录笔记','ChatExcerpt')),'Title')];
  const metadata = (label,value) => {if(value) body.push(paragraph(run(label+'  ',{bold:true})+run(value,{muted:true})));};
  function details(record) {
    metadata(tr('文件夹','Folder'),record.folder);
    metadata(tr('标签','Tags'),(record.tags||[]).map(x=>'#'+x).join(' '));
  }
  async function excerpt(item) {
    body.push(await quote(item));
    metadata(tr('批注','Annotation'),item.comment);
    if(!notesView) details(item);
    if(item.source?.url) body.push(paragraph(run(tr('来源  ','Source  '),{bold:true})+link(item.source.url,item.source.url)));
    if(!notesView) metadata(tr('收藏时间','Saved'),item.createdAt);
  }
  for(const record of records) {
    if(!notesView) {
      body.push(paragraph(run(record.source?.title || 'ChatGPT'),'Heading1'));
      await excerpt(record);
      continue;
    }
    body.push(paragraph(run(record.title || tr('未命名笔记','Untitled note')),'Heading1'));
    if(record.body) body.push(paragraph(run(record.body)));
    details(record);
    for(const [index,block] of (record.blocks || []).entries()) {
      const item = block.snapshot || {};
      body.push(paragraph(run(tr('摘录 ','Excerpt ')+(index+1)+'  '+(item.source?.title||'ChatGPT')),'Heading2'));
      await excerpt(item);
    }
  }
  parts['[Content_Types].xml']=declaration+'<Types xmlns="'+ns+'package/2006/content-types">'+
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'+
    '<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>'+
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'+
    '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>';
  parts['_rels/.rels']=relationships(['<Relationship Id="rId1" Type="'+docRel+'/officeDocument" Target="word/document.xml"/>']);
  parts['word/_rels/document.xml.rels']=relationships(rels);
  parts['word/styles.xml']=declaration+'<w:styles xmlns:w="'+word+'">'+
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/>'+
    '<w:pPr><w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr><w:rPr>'+
    '<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="Microsoft YaHei"/>'+
    '<w:sz w:val="24"/><w:lang w:val="en-US" w:eastAsia="zh-CN"/></w:rPr></w:style>'+
    [['Title','Title',36],['Heading1','heading 1',30],['Heading2','heading 2',26]].map(([id,name,size],i)=>
      '<w:style w:type="paragraph" w:styleId="'+id+'"><w:name w:val="'+name+'"/><w:basedOn w:val="Normal"/>'+
      '<w:pPr><w:keepNext/><w:spacing w:before="240"/>'+(i?'<w:outlineLvl w:val="'+(i-1)+'"/>':'')+
      '</w:pPr><w:rPr><w:b/><w:sz w:val="'+size+'"/></w:rPr></w:style>').join('')+'</w:styles>';
  parts['word/document.xml']=declaration+'<w:document xmlns:w="'+word+'" xmlns:r="'+docRel+'" xmlns:wp="'+drawing+'wordprocessingDrawing" xmlns:a="'+drawing+'main" xmlns:pic="'+drawing+'picture"><w:body>'+
    body.join('')+'<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>';
  return zipStore(parts);
}
