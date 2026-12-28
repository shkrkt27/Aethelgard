import { createTempestSkill, facing } from "./feixiao_skill.js";

export const HEAVEN_BINDS = Object.freeze({
    name: "Heaven Binds",
    cooldown: 480,
    flash: 24,
    surge: 30,
    end: 50
});

export function createHeavenBinds(runtime, waraxe, irontalon) {
    function prepare(s) {
        s.line = facing(s.player);
        // Apply the reset once, at cast time. The remaining frames are visual.
        waraxe.resetCooldown(s.id);
        irontalon.resetCooldown(s.id);
        s.finished = true;
        return true;
    }

    return createTempestSkill(runtime, HEAVEN_BINDS, { requiresTarget: false, prepare });
}
