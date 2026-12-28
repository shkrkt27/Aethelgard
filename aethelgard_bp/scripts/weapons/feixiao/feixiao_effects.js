import { FEIXIAO_FX_ID } from "../../core/helper_entities.js";
import { FEIXIAO_GUNBLADES } from "./feixiao_combat_math.js";

const CAMERA_KEY = "aethelgard:waraxe_camera";
const FORM = "aethelgard_axe_form";
export const MINT = [0.06, 1, 0.83],
    ICE = [0.05, 0.55, 1],
    WHITE = [0.8, 1, 1],
    ROSE = [1, 0.06, 0.31];

export function offset(p, dir, forward, height, side = 0) {
    return { x: p.x + dir.x * forward - dir.z * side, y: p.y + height, z: p.z + dir.z * forward + dir.x * side };
}

export function recoverTempestCamera(player) {
    try {
        if (!player.getDynamicProperty(CAMERA_KEY)) return;
        player.camera.clear();
        player.setDynamicProperty(CAMERA_KEY, undefined);
    } catch {
        /* Retry on spawn after a disconnect. */
    }
}

// Check the sightline before cutting away from the normal player camera.
// Never keep the free camera behind a wall in a confined space.
export function shot(s, origin, forward, height, side, focus) {
    const { player, line } = s;
    const location = offset(origin, line, forward, height, side);
    const delta = { x: location.x - focus.x, y: location.y - focus.y, z: location.z - focus.z };
    const distance = Math.hypot(delta.x, delta.y, delta.z);
    const direction = { x: delta.x / distance, y: delta.y / distance, z: delta.z / distance };
    if (
        !player.dimension.getBlock(location)?.isAir ||
        player.dimension.getBlockFromRay(focus, direction, { maxDistance: distance, includePassableBlocks: false })
    ) {
        recoverTempestCamera(player);
        return;
    }
    if (!player.getDynamicProperty(CAMERA_KEY)) player.setDynamicProperty(CAMERA_KEY, true);
    player.camera.setCamera("minecraft:free", { location, facingLocation: focus });
}

function pose(player, view, skill) {
    const fp = view === "first_person";
    player.playAnimation((fp ? "animation.aethelgard.feixiao_view." : "animation.aethelgard.feixiao.") + skill, {
        controller: "controller.animation.aethelgard.feixiao_" + view,
        ...(fp ? { players: [player] } : {}),
        stopExpression: `!q.is_item_name_any('slot.weapon.mainhand', 0, '${FEIXIAO_GUNBLADES}') || q.any_animation_finished`,
        blendOutTime: 0.06
    });
}

export function beginPose(player, skill, ticks) {
    // Change the rendered weapon, preserving the actual item and its slot.
    try {
        player.startItemCooldown(FORM, ticks);
    } catch {}
    try {
        pose(player, "attack", skill);
    } catch {}
    try {
        pose(player, "first_person", skill);
    } catch {}
}

export function endPose(s) {
    recoverTempestCamera(s.player);
    try {
        s.player.startItemCooldown(FORM, 0);
    } catch {}
}

export function createTempestEffects(MolangVariableMap) {
    let edgeVars, starVars, accentVars;
    function emit(dim, name, at, vars) {
        try {
            dim.spawnParticle("aethelgard:" + name, at, vars);
        } catch {}
    }

    // A tapered billboard stretched between two world points. Different layers
    // use independent widths and lifetimes to leave fine streaks after the flash.
    function line(dim, a, b, color, width, life) {
        const dx = b.x - a.x,
            dy = b.y - a.y,
            dz = b.z - a.z;
        const length = Math.hypot(dx, dy, dz);
        if (length < 0.01) return;
        const vars = (edgeVars ??= new MolangVariableMap());
        vars.setFloat("variable.gale_dx", dx / length);
        vars.setFloat("variable.gale_dy", dy / length);
        vars.setFloat("variable.gale_dz", dz / length);
        vars.setFloat("variable.gale_span", length * 0.62);
        vars.setFloat("variable.gale_width", width);
        vars.setFloat("variable.gale_life", life);
        vars.setFloat("variable.gale_r", color[0]);
        vars.setFloat("variable.gale_g", color[1]);
        vars.setFloat("variable.gale_b", color[2]);
        emit(dim, "feixiao_edge", { x: a.x + dx / 2, y: a.y + dy / 2, z: a.z + dz / 2 }, vars);
    }

    function star(dim, at, color, size) {
        const vars = (starVars ??= new MolangVariableMap());
        vars.setFloat("variable.gale_size", size);
        vars.setFloat("variable.gale_r", color[0]);
        vars.setFloat("variable.gale_g", color[1]);
        vars.setFloat("variable.gale_b", color[2]);
        emit(dim, "feixiao_star", at, vars);
    }

    // Use the pack's colliding stone fragments and annulus. These are client
    // particles only, so the upward strike never breaks terrain.
    function accent(dim, effect, at, direction, speed, size, color) {
        const vars = (accentVars ??= new MolangVariableMap());
        vars.setFloat("variable.gravity_x", direction.x);
        vars.setFloat("variable.gravity_y", direction.y);
        vars.setFloat("variable.gravity_z", direction.z);
        vars.setFloat("variable.gravity_speed", speed);
        vars.setFloat("variable.gravity_size", size);
        vars.setFloat("variable.gravity_r", color[0]);
        vars.setFloat("variable.gravity_g", color[1]);
        vars.setFloat("variable.gravity_b", color[2]);
        emit(dim, effect, at, vars);
    }

    function fracture(dim, ground, dir) {
        // The combo helper is already non-colliding, transient and excluded
        // from attacks. Mode 5 renders the impact at the floor, not on the player.
        try {
            const rig = dim.spawnEntity(FEIXIAO_FX_ID, ground, {
                initialRotation: (Math.atan2(-dir.x, dir.z) * 180) / Math.PI
            });
            rig.setProperty("aethelgard:strike", 5);
            rig.triggerEvent("aethelgard:fracture");
        } catch {
            /* The particle pass still works without the mesh. */
        }
        emit(dim, "feixiao_shockwave", offset(ground, dir, 0, 0.08));
        emit(dim, "feixiao_dust", offset(ground, dir, 0, 0.12));
        for (let i = 0; i < 9; i++) {
            const angle = i * 2.4;
            accent(
                dim,
                "gravity_pebble",
                offset(ground, dir, 0, 0.18),
                { x: Math.cos(angle) * 0.55, y: 0.84, z: Math.sin(angle) * 0.55 },
                6 + (i % 4),
                0.7 + (i % 3) * 0.43,
                [0.44, 0.64, 0.78]
            );
        }
    }
    return { emit, line, star, accent, fracture };
}
