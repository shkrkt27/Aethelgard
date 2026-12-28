export const ECHO_ENTITY_ID = "aethelgard:ruin_echo";
export const AMATERASU_PROBE_ID = "aethelgard:amaterasu_probe";
export const TARGET_MARK_ENTITY_ID = "aethelgard:target_mark";
export const CHRONOS_DIAL_ID = "aethelgard:chronos_dial";
export const SOLAR_CIRCLE_ID = "aethelgard:solar_circle";
export const SUSANO_FX = "aethelgard:susano_combo_fx";
export const TSUKUMO_FX_ID = "aethelgard:tsukumo_fx";
export const TSUKUMO_NEEDLE_ID = "aethelgard:tsukumo_needle";
export const FIRE_CHARGE_ENTITY_ID = "aethelgard:fire_charge_projectile";
export const GRAVITATION_VISUAL_ID = "aethelgard:gravitation_pull_vfx";
export const FEIXIAO_FX_ID = "aethelgard:feixiao_combo_fx";

export const HELPER_IDS = [
    ECHO_ENTITY_ID,
    AMATERASU_PROBE_ID,
    TARGET_MARK_ENTITY_ID,
    CHRONOS_DIAL_ID,
    SOLAR_CIRCLE_ID,
    SUSANO_FX,
    TSUKUMO_FX_ID,
    TSUKUMO_NEEDLE_ID,
    FIRE_CHARGE_ENTITY_ID,
    GRAVITATION_VISUAL_ID,
    FEIXIAO_FX_ID
];
const helperTypes = new Set(HELPER_IDS);

export function isHelperEntity(entity) {
    return helperTypes.has(entity?.typeId);
}
