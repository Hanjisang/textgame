export const MOBILE_GAME_MODE_MAX_WIDTH = 600;

export function isMobileGameMode(active, viewportWidth) {
    return Boolean(active) && Number(viewportWidth) <= MOBILE_GAME_MODE_MAX_WIDTH;
}

export function shouldSubmitSuggestionDirectly(viewportWidth) {
    return Number(viewportWidth) <= MOBILE_GAME_MODE_MAX_WIDTH;
}

export function shouldDefaultAssistSuggestions(viewportWidth, wasExplicitlySet = false) {
    return !wasExplicitlySet && Number(viewportWidth) <= MOBILE_GAME_MODE_MAX_WIDTH;
}

export function normalizePlayInput(value) {
    return String(value ?? '').trim();
}

export function getPlayDockViewState({ active, connected, generating, paused }) {
    const offline = Boolean(active) && (!connected || paused);
    if (!active) {
        return {
            visible: false,
            status: '',
            offline: false,
            controlsDisabled: true,
        };
    }
    if (offline) {
        return {
            visible: true,
            status: '本地模型已断开，故事暂停',
            offline: true,
            controlsDisabled: true,
        };
    }
    if (generating) {
        return {
            visible: true,
            status: '故事正在继续…',
            offline: false,
            controlsDisabled: true,
        };
    }
    return {
        visible: true,
        status: '轮到你了',
        offline: false,
        controlsDisabled: false,
    };
}
