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
        --    Original: children:[ (0,e.jsx)(StatusIcon,{item:Q}), (0,e.jsx)(GameIcon,{item:Q}), (0,e.jsx)(Labels,{item:Q}) ]
        --    Depois:   ... , (0,e.jsx)(RowBadge,{item:Q}) ]
        --    E o ícone recebe ssArt: "banner" ou "cover" quando a linha deve mostrar essa imagem (o patch 4 usa).
        {
            find = [=[children:\[\(0,\w+\.jsx\)\(\w+,\{item:\w+\}\),\(0,\w+\.jsx\)\(\w+,\{item:\w+\}\),\(0,\w+\.jsx\)\(\w+,\{item:\w+\}\)\]]=],
            file = STEAM_UI_FILES,
            transforms = {
                {
                    match   = [=[\(0,(\w+)\.jsx\)\((\w+),\{item:(\w+)\}\)\]]=],
                    replace = [=[(0,\1.jsx)(\2,{item:\3}),(0,\1.jsx)((window.PLUGIN_LIST&&#{{self}})?.SaveStateHooks?.RowBadge||(()=>null),{item:\3})]]=],
                },
                {
                    match   = [=[children:\[(\(0,[\w$]+\.jsx\)\([\w$]+,\{item:[\w$]+\}\)),\(0,([\w$]+)\.jsx\)\(([\w$]+),\{item:([\w$]+)\}\)]=],
                    replace = [=[children:[\1,(0,\2.jsx)(\3,{item:\4,ssArt:(window.PLUGIN_LIST&&#{{self}})?.SaveStateHooks?.rowArt?.()})]=],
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
        -- 4) Ícone da linha da lista de jogos: com ssArt (patch 1), pede o banner da loja ou a capa
        --    em pé no lugar do ícone. Tipo 3 = cabeçalho (460×215), 0 = capa (600×900), 4 = ícone;
        --    o componente de imagem da Steam resolve artes personalizadas e cache. Mostra mesmo
        --    com "ícones na lista" desligado e sem o anel de download (o andamento continua no
        --    texto da linha).
        --    Original: if(!Show)return null;let el=jsx(AssetImage,{app,eAssetType:Icon,className:GameIcon});return Busy(s)?jsx(Ring,...):el
        {
            find = [=["library_display_icon_in_game_list"\);if\(![\w$]+\)return null;let [\w$]+=\(0,[\w$]+\.jsx\)\([\w$]+\.[\w$]+,\{app:[\w$]+,eAssetType:[\w$]+\.[\w$]+,className:[\w$]+\(\)\.GameIcon\}\);return [\w$]+\([\w$]+\)\?]=],
            file = STEAM_UI_FILES,
            transforms = {
                {
                    match   = [=[if\(!([\w$]+)\)return null;]=],
                    replace = [=[if(!\1&&!arguments[0].ssArt)return null;]=],
                },
                {
                    match   = [=[eAssetType:([\w$]+\.[\w$]+),className:([\w$]+\(\)\.GameIcon)\}\)]=],
                    replace = [=[eAssetType:arguments[0].ssArt?(arguments[0].ssArt==="cover"?0:3):\1,className:(arguments[0].ssArt&&(window.PLUGIN_LIST&&#{{self}})?.SaveStateHooks?.rowArtClass?.(\2,arguments[0].ssArt))||\2,neverShowTitle:!!arguments[0].ssArt})]=],
                },
                {
                    match   = [=[return ([\w$]+)\(([\w$]+)\)\?]=],
                    replace = [=[return!arguments[0].ssArt&&\1(\2)?]=],
                },
            },
        },
        -- 5) Altura das linhas da lista de jogos (react-virtualized, fixa em 26px). Com banners ou capas,
        --    as linhas de jogo ficam mais altas; as de coleção continuam iguais. `this` é a lista,
        --    guardada pelo plugin para refazer as alturas quando a opção muda.
        {
            find = [=[RowHeightMeasure\(\{index:[\w$]+\}\)\{return [\w$]+<0\|\|[\w$]+>=this\.GetRowCount\(\)\?null:this\.visibleRows\[[\w$]+\]\.bIsCollection\?[\w$]+:[\w$]+\}]=],
            file = STEAM_UI_FILES,
            transforms = {
                {
                    match   = [=[\.bIsCollection\?([\w$]+):([\w$]+)\}]=],
                    replace = [=[.bIsCollection?\1:((window.PLUGIN_LIST&&#{{self}})?.SaveStateHooks?.gameRowHeight?.(this,\2)??\2)}]=],
                },
            },
        },
        -- 6) Tamanho das capas no cabeçalho da coleção: P/M/G no canto direito, junto do aviso
        --    "Mostrando só prontos para jogar" (que a Steam já alinha à direita do "Ordenar por").
        --    Original: children:Ready&&jsx("div",{className:ShowingReadyToPlay,children:...})
        --    Depois:   children:[Ready&&jsx(...),jsx(CoverSizePicker,{})]
        {
            find = [=[className:[\w$]+\(\)\.CollectionOptionsRightJustified,children:[\w$]+&&\(0,[\w$]+\.jsx\)\("div",\{className:[\w$]+\(\)\.ShowingReadyToPlay,children:\(0,[\w$]+\.[\w$]+\)\("#GameList_View_ShowingOnlyReadyToPlay"\)\}\)]=],
            file = STEAM_UI_FILES,
            transforms = {
                {
                    match   = [=[children:([\w$]+)&&\(0,([\w$]+)\.jsx\)\("div",\{className:([\w$]+\(\)\.ShowingReadyToPlay),children:(\(0,[\w$]+\.[\w$]+\)\("#GameList_View_ShowingOnlyReadyToPlay"\))\}\)]=],
                    replace = [=[children:[\1&&(0,\2.jsx)("div",{className:\3,children:\4},"ready"),(0,\2.jsx)((window.PLUGIN_LIST&&#{{self}})?.SaveStateHooks?.CoverSizePicker||(()=>null),{},"ss-cover-size")]]=],
                },
            },
        },
        -- 7) Botão de pânico no topo da lista de jogos, depois do botão de coleções (a grade).
        --    Um clique esconde os jogos adultos na hora; mostrar de novo só pelas configurações.
        --    Original: [jsx("div",{className:HomeBox,...}),jsx("div",{className:CollectionsButton,children:...(Collections,{})})]
        --    Depois:   [ ... , jsx(PanicButton,{}) ]
        {
            find = [=[className:[\w$]+\(\)\.CollectionsButton,children:\(0,[\w$]+\.jsx\)\([\w$]+\.[\w$]+,\{children:\(0,[\w$]+\.jsx\)\([\w$]+\.[\w$]+,\{direction:"right",nDelayShowMS:240,toolTipContent:\(0,[\w$]+\.[\w$]+\)\("#GameList_View_Collections"\),children:\(0,[\w$]+\.jsx\)\([\w$]+,\{\}\)\}\)\}\)\}\)\]]=],
            file = STEAM_UI_FILES,
            transforms = {
                {
                    match   = [=[children:\(0,([\w$]+)\.jsx\)\(([\w$]+),\{\}\)\}\)\}\)\}\)\]]=],
                    replace = [=[children:(0,\1.jsx)(\2,{})})})}),(0,\1.jsx)((window.PLUGIN_LIST&&#{{self}})?.SaveStateHooks?.PanicButton||(()=>null),{},"ss-panic")]]=],
                },
            },
        },
        -- 8) Aviso de linhas mudadas na lista de jogos. A Steam refaz a lista sempre que as linhas visíveis
        --    mudam, mas só redesenha: as alturas guardadas por posição ficam. Com o patch 5 as linhas de jogo
        --    e de coleção têm alturas diferentes, então a extensão refaz as alturas a partir da que mudou.
        --    Original: autorun(()=>{this.GetRowCount(),this.m_listRef.current&&...forceUpdateGrid()})
        --    Depois:   autorun(()=>{this.GetRowCount(),gameRowsChanged(this),this.m_listRef.current&&...})
        --    A Steam ainda traz uma cópia antiga desta lista num chunk, escrita como autorun((()=>{...})).
        --    O find pede o formato do sp.js, o mesmo arquivo onde o patch 5 encaixa.
        {
            find = [=[[\w$]+\)\(\(\)=>\{this\.GetRowCount\(\),this\.m_listRef\.current&&this\.m_listRef\.current\.forceUpdateGrid\(\)\}\)\)\}componentWillUnmount\(\)]=],
            file = STEAM_UI_FILES,
            transforms = {
                {
                    match   = [=[this\.GetRowCount\(\),this\.m_listRef\.current&&]=],
                    replace = [=[this.GetRowCount(),(window.PLUGIN_LIST&&#{{self}})?.SaveStateHooks?.gameRowsChanged?.(this),this.m_listRef.current&&]=],
                },
            },
        },
        -- 9) Menu do sino. Chama o hook da lista original na Steam e passa os grupos
        --    ao filtro antes de renderizar as linhas, para não sobrar um cartão vazio.
        --    A lista nativa fica em um componente próprio, inclusive sem o plugin.
        {
            find = [=[function [\w$]+\([\w$]+\)\{const\{popupRef:[\w$]+,onVisibleCallback:[\w$]+\}=[\w$]+,[\w$]+=\(0,[\w$]+\.[\w$]+\)\(\),\[[\w$]+,[\w$]+\]=[\w$]+\.useState\(!1\)]=],
            file = [=[\bsp\.js$]=],
            transforms = {
                {
                    match   = [=[function ([\w$]+)\(([\w$]+)\)\{const(\{popupRef:[\w$]+,onVisibleCallback:[\w$]+\}=[\w$]+),([\w$]+)=(\(0,[\w$]+\.[\w$]+\)\(\)),(\[[\w$]+,[\w$]+\]=([\w$]+)\.useState\(!1\))]=],
                    replace = [=[function \1(\2){const groups=\5,Filter=(window.PLUGIN_LIST&&#{{self}})?.SaveStateHooks?.NotificationMenu;return \7.createElement(Filter??\1SaveState,{...\2,ssMenu:\1SaveState,ssGroups:groups})}function \1SaveState(\2){const\3,\4=\2.ssGroups,\6]=],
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
