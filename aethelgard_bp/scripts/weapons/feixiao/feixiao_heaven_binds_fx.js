import { playSoundAt } from "../../core/spell_audio.js";
import { HEAVEN_BINDS as SKILL } from "./feixiao_heaven_binds.js";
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

const GOLD = [1, 0.59, 0.13];
const TAU = Math.PI * 2;

export function createHeavenBindsEffects(MolangVariableMap) {
    const { emit, line, star, accent } = createTempestEffects(MolangVariableMap);

    function start({ player }) {
        beginPose(player, "heaven_binds", 0);
        playSoundAt(player.dimension, "aethelgard.gravitation_pull.ignition", player.location, {
            pitch: 1.24,
            volume: 0.43
        });
    }

    // Two opposed ribbons start around the waist, then loop upright and
    // converge on the crossed blades. Draw half-tick segments for smooth tips.
    function bind(dim, p, dir, focus, age) {
        function ribbon(t, side) {
            const angle = t * 0.4;
            const lift = Math.min(1, Math.max(0, (t - 5) / 10));
            const radius = (1.52 - 0.62 * lift) * Math.min(1, (SKILL.flash - t) / 6);
            return offset(
                p,
                dir,
                0.52 * lift + side * radius * Math.cos(angle) * (1 - 0.78 * lift),
                0.55 + (focus.y - p.y - 0.55) * lift + side * radius * Math.cos(angle) * lift,
                side * radius * Math.sin(angle)
            );
        }
        for (const side of [-1, 1]) {
            const a = ribbon(age - 1, side),
                b = ribbon(age - 0.5, side),
                c = ribbon(age, side);
            line(dim, a, b, side > 0 ? MINT : ICE, 0.105, 0.36);
            line(dim, b, c, MINT, 0.082, 0.32);
            if (age % 4 === 0) star(dim, c, WHITE, 0.12);
        }
        if (age >= 13 && age % 2 === 1) {
            const charge = (age - 12) / (SKILL.flash - 12);
            line(dim, offset(focus, dir, 0, -1.08), offset(focus, dir, 0, 0.44), WHITE, 0.05, 0.18);
            star(dim, focus, GOLD, 0.09 + 0.29 * charge ** 2);
        }
    }

    function flash(dim, focus, dir) {
        star(dim, focus, GOLD, 1.08);
        accent(dim, "gravity_compression_ring", focus, dir, 0.01, 0.21, GOLD);
        for (let i = 0; i < 10; i++) {
            const a = (i * TAU) / 10 + 0.25;
            const length = i % 5 === 0 ? 2.05 : 0.85 + 0.22 * (i % 3);
            const ray = r => offset(focus, dir, 0, r * Math.sin(a), r * Math.cos(a));
            line(dim, ray(0.12), ray(length), i % 5 === 0 ? WHITE : GOLD, 0.047, 0.23);
        }
        playSoundAt(dim, "aethelgard.tsukumo.refill", focus, { pitch: 1.36, volume: 0.62 });
    }

    function surge(dim, p, dir, age) {
        const base = offset(p, dir, -0.28, 0.08);
        if (age === 0) {
            emit(dim, "feixiao_heaven_pillar", offset(base, dir, 0, 3.45));
            emit(dim, "feixiao_heaven_motes", offset(p, dir, 0, 0.81));
            emit(dim, "feixiao_shockwave", offset(p, dir, 0, 0.09));
            emit(dim, "feixiao_heaven_vortex", p);
            star(dim, base, MINT, 1.5);
            playSoundAt(dim, "aethelgard.gravitation_pull.snap", p, { pitch: 0.89, volume: 0.7 });
            playSoundAt(dim, "aethelgard.gravitation_pull.vortex", p, { pitch: 0.86, volume: 0.4 });
        }
        // The lightning is decorative. It never spawns a bolt or ignites blocks.
        if (age <= 12 && age % 3 === 0) {
            let from = base;
            const width = 1 - age / 16;
            for (let i = 1; i <= 7; i++) {
                const a = 2.57 * i + 0.76 * age;
                const to = offset(base, dir, Math.cos(a) * 0.24, i * 0.92, Math.sin(a) * 0.33);
                line(dim, from, to, MINT, width * 0.24, 0.23);
                line(dim, from, to, WHITE, width * 0.064, 0.17);
                from = to;
            }
        }
    }

    function frame(s, age) {
        const { player, line: dir } = s;
        const dim = player.dimension,
            p = player.location;
        const focus = offset(p, dir, 0.52, player.isSneaking ? 1.42 : 1.65);
        try {
            if (age === 1) shot(s, p, 3.86, 0.85, -1.23, offset(p, dir, 0, 1.14));
            if (age === 11) shot(s, p, 2.13, 1.17, 0.42, offset(focus, dir, -0.25, -0.21));
            if (age === 27) shot(s, p, 5.48, 0.77, -1.14, offset(p, dir, 0, 1.53));
            if (age === 46) recoverTempestCamera(player);
        } catch {
            recoverTempestCamera(player);
        }

        if (age === 6) {
            emit(dim, "feixiao_heaven_vortex", p);
            playSoundAt(dim, "aethelgard.gravitation_pull.vortex", p, { pitch: 1.09, volume: 0.38 });
        }
        if (age < SKILL.flash) bind(dim, p, dir, focus, age);
        if (age === SKILL.flash) flash(dim, focus, dir);
        if (age === SKILL.flash + 2) {
            accent(dim, "gravity_compression_ring", focus, dir, 0.02, 0.36, MINT);
            star(dim, focus, WHITE, 0.65);
        }
        if (age >= SKILL.surge) surge(dim, p, dir, age - SKILL.surge);
    }

    return { start, frame, end: endPose };
}
