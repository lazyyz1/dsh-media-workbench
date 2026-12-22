// Locally drawn line icons. No remote font or HTML parsing.
const paths={
  edit:'M9 9 20 20M9 15 20 4M4 6a3 3 0 1 0 6 0 3 3 0 0 0-6 0M4 18a3 3 0 1 0 6 0 3 3 0 0 0-6 0',
  chart:'M3 19h18M4 15V9h4v6M10 15V4h4v11M16 15v-4h4v4',
  review:'M3 4h18v16H3zM10 9l5 3-5 3zM3 8h18M7 4v4m5-4v4m5-4v4',
  book:'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  calendar:'M3 5h18v16H3zM7 3v4m10-4v4M3 10h18M8 14h2m4 0h2m-8 4h2',
  board:'M3 4h18v16H3zM9 4v16m6-16v16M5.5 8h1m5 0h1m5 0h1',
  home:'M8 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-3M8 2h8v5H8zM7 14l3 3 7-7',
  catalog:'M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z',
  draft:'M6 3h8l4 4v14H6zM14 3v5h4M9 12h6m-6 4h4',
  shoot:'M3 7h4l2-3h6l2 3h4v13H3zM8 13a4 4 0 1 0 8 0 4 4 0 0 0-8 0',
  receive:'M7 17H6a4 4 0 1 1 .4-8A6 6 0 0 1 18 8a4.5 4.5 0 0 1 0 9h-1M12 12v9m-3-3 3 3 3-3',
  release:'M2 10 22 3l-7 19-4-8-9-4zm9 4L22 3',
  archive:'M3 4h18v4H3zM5 8v12h14V8M10 12h4',
  upload:'M3 16v4h18v-4M12 16V3m-5 5 5-5 5 5',
  warning:'M12 3 2 21h20zM12 10v4m0 3v.1',
  arrow:'M4 12h16m-6-6 6 6-6 6',
  plus:'M12 4v16M4 12h16',
  clock:'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M12 7v5l4 2',
  team:'M4 8a3 3 0 1 0 6 0 3 3 0 1 0-6 0M2 19v-2a4 4 0 0 1 4-4h2a4 4 0 0 1 4 4v2M14 5a3 3 0 1 1 0 6m1 2a5 5 0 0 1 6 5v1'
}
export function icon(name,size=16){
  const make=tag=>document.createElementNS('http://www.w3.org/2000/svg',tag)
  const node=make('svg'),path=make('path')
  for (const [key,value] of Object.entries({viewBox:'0 0 24 24',width:size,height:size,fill:'none',
    stroke:'currentColor','stroke-width':1.75,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':true}))
    node.setAttribute(key,String(value))
  path.setAttribute('d',paths[name]??paths.draft)
  node.append(path)
  return node
}
