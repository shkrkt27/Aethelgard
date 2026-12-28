import { FEIXIAO_FX_ID } from "../../core/helper_entities.js";
import { playSoundAt } from "../../core/spell_audio.js";
import { PASSING_TEMPEST as SKILL } from "./feixiao_passing_tempest.js";
import {
    MINT,
    ICE,
    WHITE,
    offset,
    shot,
    beginPose,
    endPose,
    recoverTempestCamera,
    createTempestEffects
} from "./feixiao_effects.js";

// Hand sockets from the player pose, measured in blocks forward, up and right.
const HAND = [
    [0, 0.18, 0.91, 0.24],
    [2, 0.35, 1.73, 0.02],
    [4, 0.66, 1.53, 0.28],
    [6, 0.64, 1, 0.53],
    [8, 0.56, 1.04, 0.56],
    [10, 0.51, 1.31, 0.4],
    [14, 0.43, 1.42, 0.36],
    [19, 0.34, 1.57, 0.33],
    [22, 0.25, 1.64, 0.29],
    [23, 0.19, 1.61, 0.3],
    [25, 0.5, 1.37, 0.34],
    [27, 0.52, 1.33, 0.38],
    [29, 0.6, 0.95, 0.46]
];

function clawPosition(s, age) {
    const { player, origin, line } = s;
    if (age < SKILL.release) {
        const i = HAND.findIndex(row => row[0] > age);
        const a = HAND[i - 1],
            b = HAND[i];
        const t = (age - a[0]) / (b[0] - a[0]);
        const sample = k => a[k] + (b[k] - a[k]) * t;
        const charge = Math.max(0, (age - 8) / (SKILL.release - 8));
        return offset(player.location, line, sample(1) + 0.53 * charge, sample(2) + 0.26 * charge, sample(3));
    }
    const t = Math.min(1, (age - SKILL.release) / (SKILL.impact - SKILL.release));
    return offset(
        origin,
        line,
        1.13 + (SKILL.range - 2.63) * t,
        1.21 + Math.sin(t * Math.PI) * 0.56,
        0.46 * (1 - t) - Math.max(0, age - SKILL.impact) * 0.4
    );
}

function removeClaw(s) {
    if (!s.claw) return;
    try {
        s.claw.remove();
    } catch {
        /* The entity also has a two-second despawn timer. */
    }
    s.claw = undefined;
}

function animateClaw(s, age, point) {
    const yaw = (Math.atan2(-s.line.x, s.line.z) * 180) / Math.PI;
    try {
        if (age === 8) {
            s.claw = s.player.dimension.spawnEntity(FEIXIAO_FX_ID, point, { initialRotation: yaw });
            s.claw.triggerEvent("aethelgard:tempest_claw");
            s.claw.setProperty("aethelgard:strike", 6);
        } else if (s.claw) {
            s.claw.teleport(point, { rotation: { x: 0, y: yaw } });
        }
    } catch {
        removeClaw(s);
    }
}

export function createPassingTempestEffects(MolangVariableMap) {
    const { emit, line, star } = createTempestEffects(MolangVariableMap);

    function start(s) {
        beginPose(s.player, "passing_tempest", 0);
        playSoundAt(s.player.dimension, "aethelgard.gravitation_pull.ignition", s.player.location, {
            pitch: 1.35,
            volume: 0.48
        });
    }

    // Draw three parallel crescents over six ticks. Each strip has a soft
    // turquoise edge, a narrow white core and tapered tips.
    function sweep(s, index) {
        const dim = s.player.dimension;
        for (let band = -1; band <= 1; band++) {
            const edge = i => {
                const t = i / 18;
                const angle = (2 * t - 1) * SKILL.halfAngle;
                const radius = SKILL.range - 0.55 + band * 0.44 - 1.55 * (2 * t - 1) ** 2;
                return offset(
                    s.origin,
                    s.line,
                    Math.cos(angle) * radius,
                    1.1 + band * 0.58 + 0.58 * (t - 0.5),
                    Math.sin(angle) * radius
                );
            };
            let from = edge(index);
            for (let i = index; i < index + 3; i++) {
                const to = edge(i + 1);
                const w = Math.sin(((i + 0.5) * Math.PI) / 18);
                line(dim, from, to, MINT, 0.09 + 0.32 * w, 0.52);
                line(dim, from, to, WHITE, 0.027 + 0.057 * w, 0.39);
                if ((i + band) % 6 === 2) star(dim, to, ICE, 0.49);
                from = to;
            }
        }
    }

    function frame(s, age) {
        const { player, line: dir } = s;
        const dim = player.dimension,
            p = player.location;
        try {
            if (age === 1) shot(s, p, 2.18, 1.34, 1.82, offset(p, dir, 0.21, 1.24));
            if (age === 10) shot(s, p, 0.64, 1.41, 2.84, offset(p, dir, 0.47, 1.36));
            if (age === SKILL.release) shot(s, p, -3.65, 3.75, -4.8, offset(p, dir, SKILL.range / 2 + 0.3, 1.08));
            if (age === 48) recoverTempestCamera(player);
        } catch {
            recoverTempestCamera(player);
        }

        if (age < 44) {
            const point = clawPosition(s, age);
            animateClaw(s, age, point);
            if (age === 8) playSoundAt(dim, "aethelgard.gravitation_pull.vortex", point, { pitch: 0.91, volume: 0.52 });
            if (age === SKILL.flash) {
                playSoundAt(dim, "aethelgard.gravitation_pull.snap", point, { pitch: 1.24 });
                star(dim, point, WHITE, 1.52);
                line(dim, offset(point, dir, 0, 0, -2.1), offset(point, dir, 0, 0, 2.1), ICE, 0.063, 0.29);
                emit(dim, "feixiao_shatter", point);
            }
            if (age === SKILL.release) {
                playSoundAt(dim, "aethelgard.feixiao.combo3", p, { pitch: 1.24 });
            }
            if (age <= SKILL.impact) {
                s.tails ??= [];
                for (let k = 0; k < 3; k++) {
                    const a = age * 0.47 + (k * Math.PI * 2) / 3;
                    const r = age < 8 ? 0.1 : age < SKILL.release ? 0.22 + 0.17 * Math.sin(age * 0.35) : 0.54;
                    const next = offset(point, dir, 0, r * Math.sin(a), r * Math.cos(a));
                    if (s.tails[k])
                        line(dim, s.tails[k], next, k === 1 ? ICE : MINT, age < SKILL.release ? 0.049 : 0.18, 0.23);
                    if ((age + k * 2) % 7 === 0) star(dim, next, MINT, 0.23);
                    s.tails[k] = next;
                }
            }
        } else if (s.claw) removeClaw(s);

        const strip = age - SKILL.impact + 2;
        if (strip >= 0 && strip < 6) sweep(s, strip * 3);
        if (age === SKILL.impact) {
            const center = offset(s.origin, dir, SKILL.range - 1, 1.1);
            emit(dim, "feixiao_shatter", center);
            playSoundAt(dim, "aethelgard.susano.swing_return", center, { pitch: 1.32, fullVolumeDistance: 11 });
            for (const hit of s.impacts.slice(0, 12)) star(dim, offset(hit, dir, 0, 1), WHITE, 0.92);
            try {
                player.runCommand("camerashake add @s 0.14 0.16 positional");
            } catch {}
        }
    }

    function end(s) {
        removeClaw(s);
        endPose(s);
    }
    return { start, frame, end };
}
