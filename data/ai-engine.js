// 力士の組み合わせと、選択時に見えていた相手の技ごとに学習済みの評価を参照する。
const aiData = globalThis.keikoAI ?? {policies:{}, matchups:{}};
let memory;

function loadMatchup(){
    const key = [player.name, enemy.name].sort().join("/");
    memory = aiData.matchups[key] ?? {results:{}};
}

function restPolicy(side){
    return memory.policies?.[side.ch.name] ?? aiData.policies[side.ch.name] ?? "標準";
}

// 相手の技が終わるまでに自分の技がどれだけ入るかを区別する。
function contextKey(side, opponent){
    const remaining = opponent.end - battleTime;
    let context = "同時";
    if(opponent.count && remaining > 0){
        const ratio = remaining / (side.baseDuration * cooldownFactor(side));
        context = (opponent.tech || "休息") + (ratio >= 1 ? "全" : ratio >= .5 ? "長" : "短");
    }
    return "疲労1/" + side.ch.name + "/" + context;
}

// 中央付近の位置は取り戻しやすく、俵に近づくほど1点の重みが増す。
function positionValue(x){
    return x * (.35 + .65 * (x / ringRadius) ** 2);
}

function hpValue(hp, ch){
    return 200 * hp / ch.maxHP;
}

const finishValue = 250;

// 確定した攻撃値差が指定の時間だけ続いた場合の、HPと位置の変化を評価する。
function intervalValue(diff, candidate, other, ms, state){
    if(!diff || !ms) return 0;
    const ahead = diff > 0;
    const move = ahead ? candidate : other;
    if(!move.tech) return 0;
    const sign = ahead ? 1 : -1;
    const target = ahead ? state.foe : state.self;
    const hp = ahead ? state.enemyHP : state.hp;
    const strength = Math.abs(diff);
    const distance = movementFor(strength, move.tech);
    const damage = damageFor(strength, move.tech);
    const room = ringRadius - sign * state.x;
    const edge = ahead ? state.foeEdge : state.selfEdge;
    const fraction = Math.min(ms / move.duration, distance ? (room + edge) / distance : Infinity);
    const lost = Math.min(hp, damage * fraction);
    const shift = Math.min(room, distance * fraction);
    const justStarted = ahead ? state.selfStarts : state.foeStarts;
    const spent = Math.max(0, distance * fraction - room);
    const finish = spent >= edge - 1e-9 || (isDefenseTech(move.tech) && hp <= 0 && justStarted);
    const nextX = !finish && canSwap(move,strength) ? -state.x : state.x + sign * shift;
    return positionValue(nextX) - positionValue(state.x)
        + sign * (spent + hpValue(lost, target) + (finish ? finishValue : 0));
}

// 未公開の乱数は参照しない。独立な一様乱数の差の平均・分散を3点で近似する。
function evaluateAttack(candidate, other, ms, state){
    const diff = attackScore(candidate, other, state.hp) - attackScore(other, candidate, state.enemyHP);
    const ownScale = candidate.powerFactor * (state.hp > 0 ? 1 : .25)
        * (other.tech ? 1 : restAttackFactor);
    const foeScale = other.tech ? other.powerFactor * (state.enemyHP > 0 ? 1 : .25) : 0;
    const spread = Math.sqrt(50 * (ownScale ** 2 + foeScale ** 2));
    return (intervalValue(diff, candidate, other, ms, state)
        + intervalValue(diff - spread, candidate, other, ms, state)
        + intervalValue(diff + spread, candidate, other, ms, state)) / 3;
}

// 増加分だけを評価する。上限に達した後に架空の消耗を加算しない。
function fatigueCostValue(side, next){
    const loss = fatiguePower(side.fatigue, side.ch.stamina) - fatiguePower(next, side.ch.stamina);
    const delay = cooldownFactor(side, next) - cooldownFactor(side);
    return 100 * loss + 15 * delay;
}

const aiRandomRates = {1:.50, 2:.50, 3:.10};

function chooseCpuTech(side, opponent, hp, opponentHP, model = memory, randomRate = aiRandomRates[side.aiLevel] ?? aiRandomRates[3]){
    if(randomRate > 0 && Math.random() < randomRate){
        return techList[Math.floor(Math.random() * techList.length)];
    }
    const state = {self:side.ch, foe:opponent.ch, selfEdge:side.edge, foeEdge:opponent.edge, hp, enemyHP:opponentHP,
        x:side === left ? position : -position};
    const duration = side.baseDuration * cooldownFactor(side);
    const visible = opponent.count > 0 && opponent.end > battleTime;
    const overlap = visible ? Math.min(duration, opponent.end - battleTime) : 0;
    const current = visible ? {...opponent, roll:10} : null;
    const context = contextKey(side, opponent);
    const predictions = [];
    if(overlap < duration){
        const after = visible && !opponent.tech ? {...opponent,
            fatigue:Math.max(fatigueFloor(opponent), opponent.fatigue-overlap*fatigueRecoveryPerSecond/1000)
        } : opponent;
        for(const tech of techList){
            predictions.push({
                attack:estimateAttack(after,tech),
                probability:(opponent.history[tech]+(tech===opponent.ch.favorite ? 3 : 1))/(opponent.count+6)
            });
        }
    }
    let bestTech, bestValue = -Infinity;
    for(const tech of techList){
        const candidate = estimateAttack(side,tech);
        state.selfStarts = true;
        state.foeStarts = false;
        let expected = visible ? evaluateAttack(candidate,current,overlap,state) : 0;
        // 相手の次の技以降は、公開済みの技の頻度から残り区間の平均を予測。
        // 重複区間で交代する見込みなら、残りの予測は交代後の位置を使う。
        const initialX = state.x;
        if(visible && predictions.length){
            const diff = attackScore(candidate,current,hp) - attackScore(current,candidate,opponentHP);
            if(!(diff > 0 && opponentHP <= 0) && canSwap(diff > 0 ? candidate : current, Math.abs(diff))){
                state.x = -initialX;
                if(diff > 0) candidate.swapped = true;
            }
        }
        state.selfStarts = !visible;
        state.foeStarts = true;
        for(const p of predictions){
            expected += p.probability * evaluateAttack(candidate,p.attack,duration-overlap,state);
        }
        state.x = initialX;
        const stats = model.results[context + "/" + tech];
        // 相手の技が長く残っているほど、過去の平均より目の前のHP・位置を重視する。
        const confidence = stats ? (.25 - .20 * overlap / duration) * stats.count / (stats.count + 20) : 0;
        const value = expected * (1-confidence) + (stats?.mean ?? 0) * confidence
            - fatigueCostValue(side, candidate.fatigue) + Math.random() * 2;
        if(value > bestValue){
            bestValue = value;
            bestTech = tech;
        }
    }
    // Lv.1の全技ランダム以外の抽選では、今回のAI推奨技を除外する。
    if(side.aiLevel === 1){
        const others = techList.filter(tech => tech !== bestTech);
        return others[Math.floor(Math.random() * others.length)];
    }
    return bestTech;
}

// 通常の回復とは別に、相手の選択を見てから動く価値を毎回比較する。
const reactionMs = 40;
function timedRest(side, opponent, limit, policy, model = memory, explore = false){
    const active = opponent.end > battleTime && Number.isFinite(opponent.end);
    const remaining = active ? opponent.end - battleTime : 0;
    const hp = side === left ? playerHP : enemyHP;
    const foeHP = side === left ? enemyHP : playerHP;
    const x = side === left ? position : -position;
    const duration = side.baseDuration * cooldownFactor(side);
    const move = active && opponent.tech ? opponent : null;
    const resting = {tech:null};
    const threat = move ? attackScore({...move, roll:10}, resting, foeHP) : 0;
    const worst = move ? attackScore({...move, roll:20}, resting, foeHP) : 0;
    // 自分の技が終わった局面ごとに、今休む価値と攻撃を続ける価値を学ぶ。
    const ratio = remaining / duration;
    const window = !active ? "同時" : ratio <= .25 ? "終盤" : ratio <= .75 ? "中盤" : ratio < 1 ? "一手未満" : "一手以上";
    const load = recoverableFatigue(side);
    const key = ["休息開始1",side.ch.name,move?.tech || "待機",window,
        load < 15 ? "小" : load < 40 ? "中" : "大"].join("/");
    const direct = model.results[key + "/続行"];
    const stats = model.results[key + "/休む"];
    let best = null;
    const bias = policy === "こまめ" ? 2 : policy === "低疲労優先" ? 4 : 0;
    const fastest = opponent.baseDuration - cooldownJitterMs;
    let riskHP = 0, riskX = 0;
    // 次の技は未公開。最速で最大の攻撃を受けた場合の毎ミリ秒の損失。
    for(const tech of techList){
        const a = estimateAttack(opponent, tech);
        const strength = attackScore({...a,roll:20},resting,foeHP);
        riskHP = Math.max(riskHP,damageFor(strength,tech)/fastest);
        riskX = Math.max(riskX,movementFor(strength,tech)/fastest);
    }
    function add(ms, bonus){
        const fraction = move ? Math.min(remaining,ms)/move.duration : 0;
        const unseen = Math.max(0,ms-remaining);
        const damage = (move ? damageFor(threat,move.tech)*fraction : 0) + riskHP*unseen*.5;
        const shift = (move ? movementFor(threat,move.tech)*fraction : 0) + riskX*unseen*.5;
        const maxDamage = (move ? damageFor(worst,move.tech)*fraction : 0) + riskHP*unseen;
        const maxShift = (move ? movementFor(worst,move.tech)*fraction : 0) + riskX*unseen;
        if(x-maxShift <= -ringRadius-side.edge || (hp>0 && maxDamage>=hp)) return;
        const after = Math.max(fatigueFloor(side),side.fatigue-ms*fatigueRecoveryPerSecond/1000);
        const next = side.baseDuration*cooldownFactor(side,after);
        const delay = Math.max(0,ms+next-duration);
        const spent = Math.max(0, shift - (ringRadius + x));
        const cost = hpValue(Math.min(hp,damage),side.ch) + spent
            + positionValue(x) - positionValue(Math.max(-ringRadius,x-shift));
        const gain = bonus - cost - fatigueCostValue(side,after) - 15*delay/duration;
        if(!best || gain > best.gain) best = {ms,gain};
    }
    add(remaining+reactionMs,10);
    if(limit>0){
        for(const divisor of [1,2,4]){
            const ms = limit/divisor;
            const after = Math.max(fatigueFloor(side),side.fatigue-ms*fatigueRecoveryPerSecond/1000);
            // 相手の技の途中に休んで反撃する場合は乱数の最大延長も確保。
            if(move && ms+side.baseDuration*cooldownFactor(side,after)+cooldownJitterMs+1>remaining) continue;
            add(ms,0);
        }
    }
    if(!best) return {ms:0};
    const n = Math.min(stats?.count ?? 0,direct?.count ?? 0);
    const learned = n ? stats.mean-direct.mean : 0;
    const score = (20*(best.gain+bias)+n*learned)/(20+n);
    const rest = explore ? Math.random()<.5 : score + Math.random()*4-2 > 0;
    return {key, action:rest?"休む":"続行", ms:rest?best.ms:0};
}

function restDuration(side, opponent){
    // 開幕は即発動し、休息明けには必ず技を出す。
    if(!side.tech) return 0;
    const policy = restPolicy(side);
    const recover = policy === "休息なし" ? 0 : policy === "低疲労優先"
        ? Math.min(recoverableFatigue(side),side.fatigue-20) : recoverableFatigue(side);
    const limit = Math.max(0,recover)*1000/fatigueRecoveryPerSecond;
    return timedRest(side,opponent,limit,policy).ms;
}
