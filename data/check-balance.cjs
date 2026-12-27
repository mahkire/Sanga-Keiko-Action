// node data/check-balance.cjs
// 実在の力士データや学習結果を読まず、技の定義と計算関数だけを使用する。
const fs = require("node:fs");
const html = fs.readFileSync(__dirname + "/../index.html", "utf8");
const scripts = [...html.matchAll(/<script>([^]*?)<\/script>/g)].map(m => m[1]).join("\n");
const formulas = scripts.slice(scripts.indexOf("const techniques ="), scripts.indexOf("function currentDifference"));
const {techList, createFighter, estimateAttack, attackScore, fatiguePower, fatigueFloor, getCompatibilityBonus} =
    new Function(formulas + "\nreturn {techList, createFighter, estimateAttack, attackScore, fatiguePower, fatigueFloor, getCompatibilityBonus};")();

// 相手の技による加算と、自分の体重による加減を全16通りで個別に検査。
const assert = require("node:assert/strict");
const fighter = createFighter({power:60, technique:60, weight:60, favorite:"投げ", speed:50, stamina:50});
for(const [speed, base] of [[25,1500],[50,1000],[100,750]]){
    const side = createFighter({...fighter.ch,speed});
    assert.equal(side.baseDuration,base);
    assert.equal(estimateAttack({...side,fatigue:50},"押し").duration,base*1.5);
    assert.equal(estimateAttack({...side,fatigue:100},"寄り").duration,base*3);
}
assert.equal(fatigueFloor(fighter,10),8);
assert.equal(fatigueFloor(createFighter({stamina:25}),10),32);
assert.equal(fatigueFloor(createFighter({stamina:100}),10),2);
assert.equal(fatigueFloor(fighter,80),64);
assert.equal(fatigueFloor(fighter,100),80);
assert.equal(fatigueFloor(fighter,101),80);
for(const [tech, cost] of Object.entries({押し:6,寄り:6,投げ:10,はたき:10})){
    const first = estimateAttack(fighter,tech);
    assert.equal(first.fatigue,cost);
    for(const [stamina, factor] of [[30,4/3],[40,1.125],[100,.75]]){
        const side = createFighter({...fighter.ch, stamina});
        assert.ok(Math.abs(estimateAttack(side,tech).fatigue - cost * factor) < 1e-10);
    }
    assert.equal(first.powerFactor,1);
    assert.equal(first.duration,1000);
    const tired = estimateAttack({...fighter,fatigue:100},tech);
    assert.equal(tired.fatigue,100);
    assert.equal(tired.duration,3000);
    const foe = {tech:"寄り"};
    assert.equal(attackScore(tired,foe,300),attackScore(first,foe,300)*.9);
    assert.equal(attackScore(tired,foe,0),attackScore(first,foe,300)*.9*.25);
}
assert.equal(fatiguePower(50,50),.95);
for(const stamina of [30,50,90]){
    const side = createFighter({...fighter.ch, stamina});
    assert.equal(estimateAttack(side,"押し").powerFactor,1);
    side.fatigue = 100;
    assert.ok(Math.abs(estimateAttack(side,"寄り").powerFactor - (1 - 10 / (50 + stamina))) < 1e-10);
}

const sample = createFighter({power:50, technique:90, weight:56, speed:70, stamina:40, favorite:"投げ"});
assert.equal(estimateAttack(sample,"投げ").score,203.5);
assert.equal(estimateAttack(sample,"はたき").score,202);
const weightDelta = {押し:2.5, 寄り:5, 投げ:-2.5, はたき:-5};
for(const tech of techList){
    const attack = weight => estimateAttack(createFighter({
        power:60, technique:60, weight, favorite:tech, speed:50, stamina:50
    }), tech);
    for(const other of techList){
        const foe = {tech:other};
        const bonus = tech === "はたき" && other === "押し" ? 100 :
            tech === "投げ" && other === "寄り" ? 100 :
            tech === "投げ" && other === "押し" ? -50 :
            tech === "はたき" && other === "寄り" ? -50 : 0;
        const normal = attackScore(attack(60),foe,300);
        assert.ok(Math.abs(normal - (attack(60).score + 25 + 10 + bonus)) < 1e-8);
        assert.ok(Math.abs(attackScore(attack(70),foe,300) - normal - weightDelta[tech]) < 1e-8);
        assert.equal(attackScore(attack(60),{tech:other, weight:90},300),normal);
    }
}

// 独立な一様乱数 [0,20) 同士の差の分布で、攻撃値が上回る確率を計算する。
function advantage(d){
    if(d <= -20) return 0;
    if(d >= 20) return 1;
    return d < 0 ? (20+d)**2 / 800 : 1 - (20-d)**2 / 800;
}

const failures = [];
for(const total of [150,180,210]){
    const builds = [];
    const center = total / 3;
    for(let p=-40;p<=40;p+=10) for(let t=-40;t<=40;t+=10){
        if(Math.abs(p+t) > 40) continue;
        builds.push({power:center+p, technique:center+t, weight:center-p-t,
            maxHP:300, stamina:50, speed:50});
    }
    console.log("合計",total,"配分",builds.length);
    // 自分も相手も得意技を出す。相手4技・双方の全配分を等しい重みで評価。
    const attacks = techList.map(favorite => builds.map(b =>
        estimateAttack(createFighter({...b, favorite}), favorite)));
    const results = attacks.map(group => {
        let sum=0, count=0, counter=0, success=0, second=0;
        for(const a of group) for(const others of attacks) for(const b of others){
            const d = attackScore(a,b,300) - attackScore(b,a,300);
            if(!Number.isFinite(d)) throw Error("攻撃値が不正です");
            sum+=d;
            count++;
            if(getCompatibilityBonus(a.tech,b.tech) > 0){
                counter++;
                success+=advantage(d);
                // 自分だけ疲労100のときの乱数差は非対称なので、別途平均攻撃値差を出す。
                second+=attackScore({...a,powerFactor:fatiguePower(100,50)},b,300)-attackScore(b,a,300);
            }
        }
        console.log(group[0].tech, "平均攻撃値差", (sum/count).toFixed(3),
            counter ? "相性有利時 "+(100*success/counter).toFixed(2)+"%　自分のみ疲労100時の相性有利の平均差 "+(second/counter).toFixed(2) : "");
        return sum/count;
    });
    const gap = Math.max(Math.abs(results[0]-results[1]), Math.abs(results[2]-results[3]));
    if(gap > (total === 180 ? 0.2 : 1.5)) failures.push(total + "点で差 " + gap.toFixed(3));
}

if(failures.length) throw Error("同系統の技の期待値差が目標を超えました。"+failures.join("、"));
