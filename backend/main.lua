-- Save State for Steam — backend
-- Existe para (1) avisar o Millennium que o plugin carregou, (2) declarar os patches que encaixam
-- nossos componentes React na UI da Steam e (3) esconder os jogos ao abrir a Steam.
-- Toda a lógica de esconder roda no frontend (SharedJSContext).

local logger     = require("logger")
local millennium = require("millennium")

-- Arquivo JS da Steam onde ficam a lista de jogos e o menu do sino.
-- Até a versão de dezembro de 2026 era o "sp.js" (webpack). Desde então a Steam carrega módulos ES,
-- e o mesmo código fica num "chunk~xxxx.js" importado pelo library.js.
--
-- Os dois formatos convivem nos finds abaixo:
--   webpack:    "texto"      (0,L.we)("Chave")    className:N().NomeDaClasse    (0,e.jsx)(M.Submenu,...)
--   módulos ES: `texto`      AA(`Chave`)          className:gWr ou `aB3-x_`     (0,Y.jsx)(Wi,...)
-- e os nomes minificados podem ter "$", por isso [\w$]+ em vez de \w+.
local STEAM_UI_FILES = [=[(sp|chunk~[0-9a-f]+)\.js]=]

local function get_patches()
    return {
        -- 1) Botão de pânico no topo da lista de jogos, depois do botão de coleções (a grade).
        --    Um clique esconde os jogos na hora; mostrar de novo é pelas configurações ou por Ctrl+Shift+A.
        --    Original: [jsx("div",{className:HomeBox,...}),jsx("div",{className:CollectionsButton,children:...(Collections,{})})]
        --    Depois:   [ ... , jsx(PanicButton,{}) ]
        {
            find = [=[className:(?:[\w$]+\(\)\.CollectionsButton|`[\w-]+`|[\w$]+),children:\(0,[\w$]+\.jsx\)\([\w$.]+,\{children:\(0,[\w$]+\.jsx\)\([\w$.]+,\{direction:["`]right["`],nDelayShowMS:240,toolTipContent:(?:\(0,[\w$.]+\)|[\w$]+)\(["`]#GameList_View_Collections["`]\),children:\(0,[\w$]+\.jsx\)\([\w$]+,\{\}\)\}\)\}\)\}\)\]]=],
            file = STEAM_UI_FILES,
            transforms = {
                {
                    match   = [=[children:\(0,([\w$]+)\.jsx\)\(([\w$]+),\{\}\)\}\)\}\)\}\)\]]=],
                    replace = [=[children:(0,\1.jsx)(\2,{})})})}),(0,\1.jsx)((window.PLUGIN_LIST&&#{{self}})?.SaveStateHooks?.PanicButton||(()=>null),{},"ss-panic")]]=],
                },
            },
        },
        -- 2) Menu do sino. Chama o hook da lista original na Steam e passa os grupos
        --    ao filtro antes de renderizar as linhas, para não sobrar um cartão vazio.
        --    A lista nativa fica em um componente próprio, inclusive sem o plugin.
        --    webpack: const{...}=e,r=(0,x.y)(),[i,a]=x.useState(!1) · módulos ES: let{...}=e,r=Xoa(),[i,a]=q.useState(!1)
        --    A cópia nativa mantém o const ou let original.
        {
            find = [=[function [\w$]+\([\w$]+\)\{(?:const|let)\{popupRef:[\w$]+,onVisibleCallback:[\w$]+\}=[\w$]+,[\w$]+=(?:\(0,[\w$.]+\)|[\w$]+)\(\),\[[\w$]+,[\w$]+\]=[\w$]+\.useState\(!1\)]=],
            file = STEAM_UI_FILES,
            transforms = {
                {
                    match   = [=[function ([\w$]+)\(([\w$]+)\)\{(const|let)(\{popupRef:[\w$]+,onVisibleCallback:[\w$]+\}=[\w$]+),([\w$]+)=((?:\(0,[\w$.]+\)|[\w$]+)\(\)),(\[[\w$]+,[\w$]+\]=([\w$]+)\.useState\(!1\))]=],
                    -- O Millennium substitui com o regex do Rust: "\1S..." seria o grupo "1S...", não o 1.
                    -- Por isso o nome é SaveState_\1: depois de cada grupo vem "(", "," ou ".".
                    replace = [=[function \1(\2){const groups=\6,Filter=(window.PLUGIN_LIST&&#{{self}})?.SaveStateHooks?.NotificationMenu;return \8.createElement(Filter??SaveState_\1,{...\2,ssMenu:SaveState_\1,ssGroups:groups})}function SaveState_\1(\2){\3\4,\5=\2.ssGroups,\7]=],
                },
            },
        },
    }
end

-- "Esconder ao abrir a Steam" (configurações da extensão): liga o filtro adulto assim que o backend
-- carrega, junto com a Steam e normalmente antes das páginas, para nem a Loja mostrar um jogo adulto
-- enquanto a Biblioteca carrega. O frontend grava hideOnStart; a Biblioteca e a Loja leem hideAdult.
-- hiddenOnStartAt (ms) avisa o diagnóstico que isto rodou nesta sessão. Nada garante a ordem: a
-- Biblioteca também esconde ao carregar, e a página da Loja começa escondendo pela cópia da opção.
local function hide_adult_on_start()
    local ok, err = pcall(function()
        if millennium.config.get("hideOnStart") ~= true then return end
        local done, why = millennium.config.set("hideAdult", true)
        if not done then error(why or "config.set falhou") end
        millennium.config.set("hiddenOnStartAt", os.time() * 1000)
        logger:info("Save State for Steam: jogos adultos escondidos ao abrir a Steam")
    end)
    if not ok then
        logger:warn("Save State for Steam: não deu para esconder os jogos adultos ao abrir: " .. tostring(err))
    end
end

local function on_load()
    logger:info("Save State for Steam carregado (Millennium " .. millennium.version() .. ")")
    hide_adult_on_start() -- primeiro, para chegar antes das páginas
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
