import { tempestDamage } from "./feixiao_combat_math.js";
import { alive, clearPath, createTempestSkill, lane } from "./feixiao_skill.js";
import { hasSafeguard } from "./feixiao_safeguard.js";

export const WARAXE = Object.freeze({
    name: "Waraxe",
    range: 12,
    cooldown: 200,
    strengthTicks: 600,
    behind: 5,
    reach: 1.72,
    impact: 22,
    charge: 28,
    pierce: 38,
    end: 54,
    axeDamage: 25,
    thrustDamage: 30
});

const HEAVY = new Set([
    "minecraft:iron_golem",
    "minecraft:ravager",
    "minecraft:warden",
    "minecraft:ender_dragon",
    "minecraft:wither",
    "minecraft:elder_guardian",
    "minecraft:shulker",
    "minecraft:hoglin",
    "minecraft:zoglin",
    "minecraft:sniffer"
]);

function lightTarget(target) {
    if (HEAVY.has(target.typeId)) return false;
    try {
        const { extent } = target.getAABB();
        return Math.max(extent.x, extent.z) <= 0.75 && extent.y <= 1.3;
    } catch {
        return false;
    }
}

// Use the caster's ground plane, never the airborne victim's Y. Require floor
// support and an unobstructed route before asking the engine to check the body.
function move(player, line, distance) {
    const from = player.location,
        dim = player.dimension;
    if (!clearPath(dim, from, line, distance)) return false;
    const end = { x: from.x + line.x * distance, y: from.y, z: from.z + line.z * distance };
    const floor = dim.getBlockFromRay(
        { ...end, y: end.y + 0.12 },
        { x: 0, y: -1, z: 0 },
        {
            maxDistance: 1.22,
            includeLiquidBlocks: true,
            includePassableBlocks: false
        }
    )?.block;
    if (!floor || floor.isLiquid || /:(magma|cactus|campfire|soul_campfire|powder_snow)$/.test(floor.typeId))
        return false;
    const body = dim.getBlock(end);
    if (!body || /:(flowing_lava|lava|fire|soul_fire|powder_snow)$/.test(body.typeId)) return false;
    return player.tryTeleport(end, { checkForBlocks: true, keepVelocity: false });
}

export function createWaraxe(runtime) {
    const { hit } = runtime;

    function prepare({ player }) {
        const strength = player.getEffect("strength");
        if (
            !strength ||
            strength.amplifier < 1 ||
            (strength.amplifier === 1 && strength.duration < WARAXE.strengthTicks)
        ) {
            player.addEffect("strength", WARAXE.strengthTicks, { amplifier: 1, showParticles: false });
        }
        return true;
    }

    function advance(s, age) {
        const { player, target } = s;
        const line = lane(player.location, s.point);
        if (!line || line.distance > WARAXE.range + 2 || Math.abs(s.point.y - player.location.y) > 4.5) return false;
        s.line = line;
        if (age >= 17 && age < WARAXE.impact && line.distance > WARAXE.reach) {
            // Close the gap over five ticks, easing into the upward cut.
            const step = (line.distance - WARAXE.reach) / (WARAXE.impact - age);
            if (!move(player, line, step)) return false;
        }
        if (age === WARAXE.impact) {
            if (
                line.distance > 3.6 ||
                Math.abs(s.point.y - player.location.y) > 2.5 ||
                !clearPath(player.dimension, player.location, line, line.distance)
            )
                return false;
            if (!hit(player, target, tempestDamage(player, WARAXE.axeDamage))) return false;
            s.defeated = !alive(target);
            if (!s.defeated && lightTarget(target) && !hasSafeguard(target)) {
                try {
                    target.applyKnockback({ x: line.x * 0.09, z: line.z * 0.09 }, 0.64);
                } catch {}
            }
        }
        if (age === WARAXE.pierce) {
            if (line.distance > WARAXE.range || !clearPath(player.dimension, player.location, line, line.distance))
                return false;
            s.departure = { ...player.location };
            s.moved = move(player, line, line.distance + WARAXE.behind);
            if (!s.defeated) hit(player, target, tempestDamage(player, WARAXE.thrustDamage));
            s.finished = true;
        }
        return true;
    }

    return createTempestSkill(runtime, WARAXE, {
        prepare,
        advance,
        label: age => (age < WARAXE.charge ? "§bWaraxe" : "§dThunderhunt")
    });
}
