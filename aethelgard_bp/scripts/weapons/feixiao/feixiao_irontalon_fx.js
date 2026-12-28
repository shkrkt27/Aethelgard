import { playSoundAt } from "../../core/spell_audio.js";
import { IRONTALON } from "./feixiao_irontalon.js";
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

const GOLD = [1, 0.67, 0.23];

export function createIrontalonEffects(MolangVariableMap) {
    const { emit, line, star, fracture } = createTempestEffects(MolangVariableMap);

    function start(s) {
        beginPose(s.player, "irontalon", 46);
    }

    function frame(s, age) {
        const { player, ground, line: dir } = s;
        const p = player.location,
            dim = player.dimension;

        // Hold the first shot for the afterimage, then follow the weapon into
        // the dive. Use the normal view if the camera would clip into blocks.
        try {
            if (age === 1) shot(s, p, 2.7, 1.2, -1.55, offset(p, dir, 0, 1));
            if (age === IRONTALON.leap + 3) shot(s, p, -1.8, 0.45, -3.8, offset(p, dir, 0, 1.1));
            if (age === IRONTALON.dive) shot(s, ground, 0.8, 1.15, 5.7, offset(ground, dir, -0.44, 2.2));
            if (age === IRONTALON.impact + 2) shot(s, ground, 0.42, 0.62, 4.3, offset(ground, dir, -0.52, 0.87));
            if (age === 46) recoverTempestCamera(player);
        } catch {
            recoverTempestCamera(player);
        }

        if (age === IRONTALON.leap) {
            emit(dim, "feixiao_dash_glitch", s.departure);
            playSoundAt(dim, "aethelgard.feixiao.dash", s.departure, { maxDistance: 24, pitch: 1.15 });
            for (let i = -1; i <= 1; i++) {
                line(
                    dim,
                    offset(s.departure, dir, 0, 0.1, i * 0.35),
                    offset(s.departure, dir, 0, 2.7 - Math.abs(i) * 0.4, i * 0.12),
                    MINT,
                    0.08,
                    0.24
                );
            }
        }
        if (age > IRONTALON.leap && age <= IRONTALON.dive) {
            // Three tightening ribbons spiral into the raised axe head.
            const t = (age - IRONTALON.leap) / (IRONTALON.dive - IRONTALON.leap);
            const socket = offset(p, dir, -0.69, 1.28 + t * 0.7, 0.88);
            const r = 2.45 * (1 - t) + 0.11;
            for (let i = 0; i < 3; i++) {
                const a = t * Math.PI * 1.7 + (i * Math.PI * 2) / 3;
                const point = offset(socket, dir, Math.cos(a) * r, Math.sin(a) * r * 0.65, Math.sin(a) * r);
                s.tails ??= [];
                if (s.tails[i]) line(dim, s.tails[i], point, i === 1 ? WHITE : MINT, 0.06, 0.21);
                s.tails[i] = point;
            }
            if (age % 3 === 0) star(dim, socket, MINT, 0.24 + t * 0.65);
            if (age === 17) playSoundAt(dim, "aethelgard.susano.swing_open", p, { pitch: 0.78, volume: 0.6 });
        }
        if (age >= IRONTALON.dive && age < IRONTALON.impact) {
            for (const side of [-0.42, 0, 0.42]) {
                line(
                    dim,
                    offset(p, dir, 0.3, 0.6, side),
                    offset(p, dir, -0.6, 3, side * 1.8),
                    side === 0 ? WHITE : MINT,
                    0.13,
                    0.17
                );
            }
        }
        if (age === IRONTALON.impact) {
            playSoundAt(dim, "aethelgard.explosion_impact_crack", ground, { pitch: 1.28, maxDistance: 32 });
            try {
                player.runCommand("camerashake add @s 0.24 0.22 positional");
            } catch {}
            fracture(dim, ground, dir);
            const center = offset(ground, dir, 0, 0.22);
            star(dim, center, WHITE, 1.75);
            emit(dim, "feixiao_shatter", center);
            for (let i = -3; i <= 3; i++) {
                const h = 5.2 - Math.abs(i) * 0.9;
                const b = offset(ground, dir, i * 0.28, h, i * 0.5);
                line(dim, center, b, i === 0 ? WHITE : i % 2 ? MINT : ICE, 0.42 - Math.abs(i) * 0.085, 0.39);
                if (Math.abs(i) === 1) line(dim, center, offset(b, dir, 0.25, 0.3), GOLD, 0.07, 0.25);
            }
        }
        if (age === IRONTALON.impact + 4) star(dim, offset(ground, dir, 0, 0.28), ICE, 0.78);
    }
    return { start, frame, end: endPose };
}
