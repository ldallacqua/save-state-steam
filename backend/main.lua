-- Save State for Steam — backend
-- Só existe para (1) avisar o Millennium que o plugin carregou e
-- (2) declarar os patches que encaixam nossos componentes React na UI da Steam.
-- Toda a lógica de coleções roda no frontend (SharedJSContext).

local logger     = require("logger")
local millennium = require("millennium")

-- Arquivo JS da Steam onde ficam a lista de jogos e a barra do botão Jogar.
-- Hoje é "sp.js"; "chunk~xxxx.js" cobre o nome usado em versões anteriores.
local STEAM_UI_FILES = [=[(sp|chunk~[0-9a-f]+)\.js]=]

local function get_patches()
    return {
        -- 1) Selo de status no fim de cada linha da lista de jogos (sidebar).
        --    Original: children:[ (0,e.jsx)(Icon,{item:Q}), (0,e.jsx)(Labels,{item:Q}), (0,e.jsx)(StatusIcon,{item:Q}) ]
        --    Depois:   ... , (0,e.jsx)(RowBadge,{item:Q}) ]
        {
            find = [=[children:\[\(0,\w+\.jsx\)\(\w+,\{item:\w+\}\),\(0,\w+\.jsx\)\(\w+,\{item:\w+\}\),\(0,\w+\.jsx\)\(\w+,\{item:\w+\}\)\]]=],
            file = STEAM_UI_FILES,
            transforms = {
                {
                    match   = [=[\(0,(\w+)\.jsx\)\((\w+),\{item:(\w+)\}\)\]]=],
                    replace = [=[(0,\1.jsx)(\2,{item:\3}),(0,\1.jsx)((window.PLUGIN_LIST&&#{{self}})?.SaveStateHooks?.RowBadge||(()=>null),{item:\3})]]=],
                },
            },
        },
        -- 2) Seletor de status na barra do botão Jogar (página do jogo),
        --    como primeiro item do grupo de botões da direita.
        {
            find = [=[className:\w+\(\)\.AppButtonsContainer,children:\[\(0,\w+\.jsx\)\(\w+,\{\.\.\.this\.props\}\),\(0,\w+\.jsx\)\(\w+,\{overview:\w+,]=],
            file = STEAM_UI_FILES,
            transforms = {
                {
                    match   = [=[children:\[\(0,(\w+)\.jsx\)\((\w+),\{\.\.\.this\.props\}\),\(0,(\w+)\.jsx\)\((\w+),\{overview:(\w+),]=],
                    replace = [=[children:[(0,\1.jsx)((window.PLUGIN_LIST&&#{{self}})?.SaveStateHooks?.StatusPicker||(()=>null),{overview:\5}),(0,\1.jsx)(\2,{...this.props}),(0,\3.jsx)(\4,{overview:\5,]=],
                },
            },
        },
        -- 3) Menu do botão direito de um jogo: troca "Adicionar a ▸" / "Remover de ▸" por
        --    "Status ▸". Original: Add.length>0&&jsx(Submenu,{label,children:Add}),
        --                          Remove.length>0&&jsx(Submenu,{label,children:Remove}),
        --    Depois: ...(ContextMenuItems?.({...}) ?? [os dois submenus originais]),
        --    Se o plugin não carregar (ou der erro), a Steam mostra o menu original.
        {
            find = [=[\w+\.length>0&&\(0,\w+\.jsx\)\(\w+\.\w+,\{label:\(0,\w+\.\w+\)\("AddToCollection",\w+\.length\),children:\w+\}\),\w+\.length>0&&\(0,\w+\.jsx\)\(\w+\.\w+,\{label:\(0,\w+\.\w+\)\("RemoveFromCollection",\w+\.length\),children:\w+\}\),]=],
            file = STEAM_UI_FILES,
            transforms = {
                {
                    match   = [=[(\w+)\.length>0&&\(0,(\w+)\.jsx\)\((\w+)\.(\w+),\{label:(\(0,\w+\.\w+\)\("AddToCollection",(\w+)\.length\)),children:\w+\}\),(\w+)\.length>0&&\(0,\w+\.jsx\)\(\w+\.\w+,\{label:(\(0,\w+\.\w+\)\("RemoveFromCollection",\w+\.length\)),children:\w+\}\),]=],
                    replace = [=[...((window.PLUGIN_LIST&&#{{self}})?.SaveStateHooks?.ContextMenuItems?.({apps:\6,rgCanAdd:\1,rgCanRemove:\7,menu:\3,submenuKey:"\4",addLabel:\5,removeLabel:\8})??[\1.length>0&&(0,\2.jsx)(\3.\4,{label:\5,children:\1}),\7.length>0&&(0,\2.jsx)(\3.\4,{label:\8,children:\7})]),]=],
                },
            },
        },
    }
end

local function on_load()
    logger:info("Save State for Steam carregado (Millennium " .. millennium.version() .. ")")
    millennium.ready()
end

local function on_unload()
    logger:info("Save State for Steam descarregado")
end

local function on_frontend_loaded()
    logger:info("Save State for Steam: frontend carregado")
end

return {
    on_load = on_load,
    on_unload = on_unload,
    on_frontend_loaded = on_frontend_loaded,
    patches = get_patches(),
}
