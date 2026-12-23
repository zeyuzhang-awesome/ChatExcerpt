// Shared by the isolated content script and the side panel.
const excerptMarks = (() => {
  const zh = /^zh/i.test(chrome.i18n?.getUILanguage() || navigator.language);
  const labels = zh
    ? {yellow:'黄色',green:'绿色',blue:'蓝色',pink:'粉色',purple:'紫色',none:'无底色',redText:'红色字体',underline:'下划线'}
    : {yellow:'Yellow',green:'Green',blue:'Blue',pink:'Pink',purple:'Purple',none:'No fill',redText:'Red text',underline:'Underline'};
  const fills = {yellow:'#FFF0A6',green:'#BDEFC9',blue:'#BEDFFF',pink:'#FFD1E5',purple:'#E4D2FF'};
  const color = value => typeof value === 'string' && (value === 'none' || Object.hasOwn(fills,value)) ? value : 'yellow';

  function read(item) {
    return {highlightColor:color(item.highlightColor),redText:item.redText === true,underline:item.underline === true};
  }

  function decorate(target, item, preview=false) {
    const style = read(item);
    const fill = fills[style.highlightColor];
    target.style.backgroundColor = preview ? (fill || 'transparent') : '';
    target.classList.toggle('ce-red',style.redText);
    target.style.color = preview && !style.redText && fill ? '#172524' : '';
    target.style.textDecoration = style.underline ? 'underline' : '';
    target.style.textUnderlineOffset = '0.18em';
  }

  function mount(root, item, onChange) {
    const state = read(item);
    const extra = ['pink','purple'];
    const bar = document.createElement('div');
    bar.className = 'ce-markbar';
    bar.setAttribute('role','group');
    bar.setAttribute('aria-label',zh?'摘录格式':'Excerpt formatting');
    const tools = new Map();
    function button(key,title,icon,handler) {
      const el = document.createElement('button');
      el.type = 'button';
      el.dataset.mark = key;
      el.title = title;
      el.setAttribute('aria-label',title);
      el.innerHTML = icon;
      el.onclick = () => { handler(); update(); };
      tools.set(key,el);
      bar.append(el);
      return el;
    }
    const tick = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="m5 12 5 5 9-10"/></svg>';
    for(const key of Object.keys(fills)) {
      const title = labels[key] + (zh ? '高亮，再点取消' : ' highlight. Click again to remove');
      button(key,title,'<span>'+tick+'</span>',()=>{
        state.highlightColor = state.highlightColor === key ? 'none' : key;
      }).style.setProperty('--ce-swatch',fills[key]);
    }
    let expanded = extra.includes(state.highlightColor);
    const more = button('more',zh?'更多颜色':'More colors',
      '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>',()=>{ expanded = !expanded; });
    button('redText',labels.redText,'<span aria-hidden="true">A</span>',()=>{state.redText=!state.redText;});
    button('underline',labels.underline,'<span aria-hidden="true">U</span>',()=>{state.underline=!state.underline;});
    function update() {
      for(const [key,el] of tools) {
        if(key==='more') continue;
        const active = key===state.highlightColor || state[key] === true;
        el.setAttribute('aria-pressed',String(active));
        el.hidden = extra.includes(key) && !expanded && !active;
      }
      more.setAttribute('aria-expanded',String(expanded));
      onChange?.({...state});
    }
    root.replaceChildren(bar);
    update();
    return () => ({...state});
  }

  return {read, color, mount, decorate, labels, fills};
})();
