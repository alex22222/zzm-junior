const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const code = fs.readFileSync(require.resolve('../shared/practice.js'), 'utf8')
const topics = vm.runInNewContext(code + '\ntopics')
function check(id, expected) {
  const drills = topics.find(t => t.id === id).drills.slice(0,expected.length)
  assert.deepEqual(Array.from(drills, d => d[1]), expected)
}
const range = (a,b) => Array.from({length:b-a+1}, (_,i) => i+a)

test('去绝对值的三个结果在不同取值下相符', () => {
  const abs = Math.abs
  for (const a of [-1.5,-1,-0.25]) {
    for (const b of [2.1,3,4]) assert.equal(abs(a)+abs(a+b), b)
  }
  for (const a of [3,5,7]) {
    for (const b of [-2,-1]) {
      const c = b-2
      assert.equal(abs(a-c)-abs(a-b-c)+abs(b), 0)
      assert.equal(abs(a-b)-abs(a+b), -2*b)
    }
  }
  check('sign', ['b','0','−2b，代入得 ' + (abs(5+2)-abs(5-2))])
})

test('按原式分别复算系数、分数、增量和总数', () => {
  const y = 3*3+5*2
  const fraction = 8*(16+5)/7
  const height = (72+9*18)/10
  const km = (46+36+43+38+45)/10
  check('check', [`−3x＋(${y}/24)y`,`−${fraction}/41`,height+' 厘米',km+' 千米'])
  const sales = [74,89,83]
  const group = range(1,100).filter(x => 2*(x/4+6) === x+6)
  check('base', [Math.max(...sales)+' 件，'+sales.reduce((a,b)=>a+b)/3+' 件', (18/6)+'/2，'+((18-12)/6)+'/2', group+' 人'])
})

test('枚举天数，代回产量和利润，核对两问的单位', () => {
  const road = range(1,100).find(x => x/5+18+x/2 === x)
  const perimeter = 2*(6*4+2*4+3*4-2)
  const d = range(0,8).find(x => 4*x+6*(8-x) === 38)
  const money = (4*d*5+6*(8-d)*3)/10
  check('parts', [`${road} 米，${road/2} 米`,`22a−4，代入得 ${perimeter}`,`制罐 ${d} 天，包装 ${8-d} 天，${money} 万元`])
  const people = range(1,50).find(x => 4*x+6 === 6*x-4)
  const a = (10+2)/2
  const seats = 14-4+2
  check('card', [`① ${people} 人　② ${6*people-4} 支`,`① a＝${a}　② m＝${a-2}`,`① ${seats} 座　② ${3*(seats+4)} 座`])
})

test('遍历数对、路标和重合点', () => {
  const gcd = (x,y) => y ? gcd(y,x%y) : x
  const pairs = range(1,42).filter(x => gcd(x,84-x) === 14).map(x => '('+x+','+(84-x)+')')
  const spacing = gcd(168,120)
  const lights = range(0,180).filter(x => x%12 === 0 && x%15 === 0)
  check('factor', [`${2*2*3*7}＝2×2×3×7，数对为 ${pairs}`,`${spacing} 米，${288/spacing+1} 个`,lights.length+' 盏'])
})

test('绝对值的两解、一解、无解，以及直接迭代的周期输出', () => {
  const values = range(-20,20)
  const roots = values.filter(x => Math.abs(x-Math.abs(5-2)) === 4)
  const zero = values.flatMap(x => values.filter(y => Math.abs(x-3)+Math.abs(y+2) === 0).map(y => [x,y]))
  assert.deepEqual(roots, [-1,7])
  assert.deepEqual(zero, [[3,-2]])
  check('rule', [`x＝${roots[1]} 或 −${-roots[0]}`,'x＝3，y＝−2','前者 x＝'+6/2+'，后者无解'])
  let first = 81, second = 32
  for (let i=0; i<101; i++) first = first === 1 ? first+2 : first/3
  for (let i=0; i<100; i++) second = second === 1 ? second+3 : second/2
  check('cycle', [String(first), String(second)])
})
