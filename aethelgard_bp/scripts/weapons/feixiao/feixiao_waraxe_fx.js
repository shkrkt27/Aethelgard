import { playSoundAt } from "../../core/spell_audio.js";
import { WARAXE } from "./feixiao_waraxe.js";
import {
    MINT,
    ICE,
    WHITE,
    ROSE,
    offset,
    shot,
    beginPose,
    endPose,
    recoverTempestCamera,
    createTempestEffects
} from "./feixiao_effects.js";

// Sampled socket path from the third-person pose, in local blocks (forward,
// up, right). Connecting world samples also captures the caster's approach.
const AXE_PATH = [
    [-0.05, 1.28, 1.14],
    [-0.1, 1.12, 1.36],
    [-0.13, 0.85, 1.72],
    [0.65, 0.39, 1.53],
    [1.54, 0.53, 0.96],
    [1.72, 1.03, 0.04],
    [1.43, 1.92, -0.53],
    [0.79, 2.48, -0.73],
    [0.62, 2.62, -0.59]
];

export function createWaraxeEffects(MolangVariableMap) {
    const { emit, line, star, accent, fracture } = createTempestEffects(MolangVariableMap);

    function start(s) {
        const { player } = s;
        playSoundAt(player.dimension, "aethelgard.feixiao.waraxe", player.location, { maxDistance: 36 });
        beginPose(player, "waraxe", WARAXE.charge);
    }

    function frame(s, age) {
        const { player, line: dir, point: target } = s;
        const p = player.location,
            dim = player.dimension;
        const center = offset(target, dir, 0, 0.9);
        if ((age >= 16 && age <= WARAXE.impact) || age === WARAXE.pierce - 1) {
            // Keep the visible blade and the tracked attack lane aligned as a mob moves.
            try {
                player.setRotation({ x: 0, y: (Math.atan2(-dir.x, dir.z) * 180) / Math.PI });
            } catch {}
        }
        if (age === WARAXE.charge) {
            playSoundAt(dim, "aethelgard.feixiao.thunderhunt", p, { maxDistance: 42 });
        }
        if (age === WARAXE.impact || age === WARAXE.pierce) {
            try {
                player.runCommand("camerashake add @s 0.17 0.18 positional");
            } catch {}
        }
        try {
            if (age === 2) shot(s, p, 1.15, 1.55, 2.25, offset(p, dir, 0, 1.22));
            if (age === 16) shot(s, target, -1.25, 0.75, 4.25, offset(target, dir, -1, 1.16));
            if (age === WARAXE.charge) shot(s, p, -2.05, 1.35, -1.08, center);
            if (age === WARAXE.pierce && s.moved) {
                recoverTempestCamera(player);
                shot(s, p, 2.2, 1.1, 2.3, offset(p, dir, -1.25, 1.04));
            }
            if (age === WARAXE.end - 2) recoverTempestCamera(player);
        } catch {
            recoverTempestCamera(player);
        }
        try {
            if (age >= 1 && age <= 10) {
                const t = age * 0.55;
                const a = offset(p, dir, Math.sin(t) * 0.71, 0.18 * age, Math.cos(t) * 0.76);
                const b = offset(p, dir, Math.sin(t + 0.6) * 0.65, 0.18 * age + 0.26, Math.cos(t + 0.6) * 0.76);
                line(dim, a, b, MINT, 0.055, 0.25);
                if (age === 7) star(dim, b, MINT, 0.61);
            }
            const sample = AXE_PATH[age - 17];
            if (sample) {
                const b = offset(p, dir, ...sample);
                const a = s.lastEdge;
                s.lastEdge = b;
                if (a) {
                    line(dim, a, b, MINT, 0.28, 0.28);
                    line(dim, a, b, WHITE, 0.065, 0.21);
                    line(dim, offset(a, dir, -0.15, 0.17), offset(b, dir, -0.15, 0.17), ICE, 0.028, 0.33);
                }
            }
            if (age === WARAXE.impact) {
                star(dim, center, MINT, 1.45);
                emit(dim, "feixiao_shatter", center);
                const floor = dim.getBlockFromRay(
                    offset(target, dir, 0, 0.35),
                    { x: 0, y: -1, z: 0 },
                    { maxDistance: 3, includeLiquidBlocks: true, includePassableBlocks: false }
                );
                if (floor && !floor.block.isLiquid) {
                    const y = floor.block.location.y + floor.faceLocation.y;
                    fracture(dim, { ...target, y }, dir);
                }
                for (let i = -2; i <= 2; i++) {
                    line(
                        dim,
                        offset(target, dir, -0.5, 0.1),
                        offset(target, dir, 0.68, 4.5 - Math.abs(i), i * 0.73),
                        i === 0 ? WHITE : ICE,
                        i === 0 ? 0.17 : 0.08,
                        0.32
                    );
                }
            }
            if (age >= WARAXE.charge && age < WARAXE.pierce) {
                const t = (age - WARAXE.charge) / (WARAXE.pierce - WARAXE.charge);
                const tip = offset(p, dir, 0.9, 1.15, 0.26);
                if (age % 2 === 0) star(dim, tip, ROSE, 0.14 + 0.65 * t * t);
                if (age === WARAXE.pierce - 4) accent(dim, "gravity_compression_ring", tip, dir, 0.01, 0.16, ROSE);
                if (age === WARAXE.pierce - 2) {
                    line(dim, offset(tip, dir, 0, 0, -1), offset(tip, dir, 0, 0, 1), ROSE, 0.034, 0.16);
                    star(dim, tip, WHITE, 0.34);
                }
                for (let i = 0; i < 3; i++) {
                    const angle = age * 1.47 + i * 2.094;
                    const side = Math.cos(angle),
                        up = Math.sin(angle);
                    line(
                        dim,
                        offset(tip, dir, -1.4, up * 0.84, side * 1.1),
                        offset(tip, dir, 0, up * 0.14, side * 0.14),
                        ICE,
                        0.035,
                        0.14
                    );
                }
            }
            if (age === WARAXE.pierce) {
                const a = offset(s.departure, dir, -0.45, 1.12);
                const b = s.moved ? offset(p, dir, 0.45, 1.04) : center;
                line(dim, a, b, ROSE, 0.41, 0.19);
                line(dim, a, b, WHITE, 0.13, 0.29);
                star(dim, center, ROSE, 1.74);
                emit(dim, "feixiao_shatter", center);
                for (let i = 0; i < 12; i++) {
                    const angle = (i * Math.PI) / 6;
                    const end = i % 2 ? a : b;
                    line(
                        dim,
                        center,
                        offset(end, dir, 0, Math.sin(angle) * 0.94, Math.cos(angle) * 1.43),
                        i % 3 ? ICE : MINT,
                        0.035 + 0.025 * (i % 4),
                        0.32 + (i % 4) * 0.08
                    );
                }
            }
            if (age === WARAXE.pierce + 3) star(dim, center, ICE, 1.24);
        } catch {
            /* Cosmetic failures must not interrupt the second strike. */
        }
    }

    return { start, frame, end: endPose };
}
