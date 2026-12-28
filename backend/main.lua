-- Save State for Steam — backend
-- Existe para (1) avisar o Millennium que o plugin carregou, (2) declarar os patches que encaixam
-- nossos componentes React na UI da Steam, (3) esconder os jogos adultos ao abrir a Steam,
-- (4) gravar o CSV da lista de jogos, (5) guardar as notas dos jogos e (6) falar com o Save State
-- para sincronizar as notas. Toda a lógica de coleções e de sincronização roda no frontend
-- (SharedJSContext).

local logger     = require("logger")
local millennium = require("millennium")
local fs         = require("fs")
local utils      = require("utils")

-- Arquivo JS da Steam onde ficam a lista de jogos e a barra do botão Jogar.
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
        -- 1) Selo de status no fim de cada linha da lista de jogos (sidebar).
        --    Original: children:[ (0,e.jsx)(StatusIcon,{item:Q}), (0,e.jsx)(GameIcon,{item:Q}), (0,e.jsx)(Labels,{item:Q}) ]
        --    Depois:   ... , (0,e.jsx)(RowBadge,{item:Q}) ]
        --    E o ícone recebe ssArt: "banner" ou "cover" quando a linha deve mostrar essa imagem (o patch 4 usa).
        {
            find = [=[children:\[\(0,[\w$]+\.jsx\)\([\w$]+,\{item:[\w$]+\}\),\(0,[\w$]+\.jsx\)\([\w$]+,\{item:[\w$]+\}\),\(0,[\w$]+\.jsx\)\([\w$]+,\{item:[\w$]+\}\)\]]=],
            file = STEAM_UI_FILES,
            transforms = {
                {
                    match   = [=[\(0,([\w$]+)\.jsx\)\(([\w$]+),\{item:([\w$]+)\}\)\]]=],
                    replace = [=[(0,\1.jsx)(\2,{item:\3}),(0,\1.jsx)((window.PLUGIN_LIST&&#{{self}})?.SaveStateHooks?.RowBadge||(()=>null),{item:\3})]]=],
                },
                {
                    match   = [=[children:\[(\(0,[\w$]+\.jsx\)\([\w$]+,\{item:[\w$]+\}\)),\(0,([\w$]+)\.jsx\)\(([\w$]+),\{item:([\w$]+)\}\)]=],
                    replace = [=[children:[\1,(0,\2.jsx)(\3,{item:\4,ssArt:(window.PLUGIN_LIST&&#{{self}})?.SaveStateHooks?.rowArt?.()})]=],
                },
            },
        },
        -- 2) Seletor de status na barra do botão Jogar (página do jogo),
        --    como primeiro item do grupo de botões da direita (AppButtonsContainer no webpack; nos
        --    módulos ES a classe é só um nome, e o par {...this.props} + {overview} identifica o grupo).
        {
            find = [=[className:[\w$]+(?:\(\)\.AppButtonsContainer)?,children:\[\(0,[\w$]+\.jsx\)\([\w$]+,\{\.\.\.this\.props\}\),\(0,[\w$]+\.jsx\)\([\w$]+,\{overview:[\w$]+,]=],
            file = STEAM_UI_FILES,
            transforms = {
                {
                    match   = [=[children:\[\(0,([\w$]+)\.jsx\)\(([\w$]+),\{\.\.\.this\.props\}\),\(0,([\w$]+)\.jsx\)\(([\w$]+),\{overview:([\w$]+),]=],
                    replace = [=[children:[(0,\1.jsx)((window.PLUGIN_LIST&&#{{self}})?.SaveStateHooks?.StatusPicker||(()=>null),{overview:\5}),(0,\1.jsx)(\2,{...this.props}),(0,\3.jsx)(\4,{overview:\5,]=],
                },
            },
        },
        -- 3) Menu do botão direito de um jogo: troca "Adicionar a ▸" / "Remover de ▸" por
        --    "Status ▸". Original: Add.length>0&&jsx(Submenu,{label,children:Add}),
        --                          Remove.length>0&&jsx(Submenu,{label,children:Remove}),
        --    Depois: ...(ContextMenuItems?.({...}) ?? [os dois submenus originais]),
        --    Se o plugin não carregar (ou der erro), a Steam mostra o menu original.
        --    O Submenu vai como componente (M.Submenu no webpack, Wi nos módulos ES); MenuItem e o
        --    separador a extensão tira dos itens de rgCanAdd, que a Steam monta com eles.
        {
            find = [=[[\w$]+\.length>0&&\(0,[\w$]+\.jsx\)\([\w$.]+,\{label:(?:\(0,[\w$.]+\)|[\w$]+)\(["`]AddToCollection["`],[\w$]+\.length\),children:[\w$]+\}\),[\w$]+\.length>0&&\(0,[\w$]+\.jsx\)\([\w$.]+,\{label:(?:\(0,[\w$.]+\)|[\w$]+)\(["`]RemoveFromCollection["`],[\w$]+\.length\),children:[\w$]+\}\),]=],
            file = STEAM_UI_FILES,
            transforms = {
                {
                    match   = [=[([\w$]+)\.length>0&&\(0,([\w$]+)\.jsx\)\(([\w$.]+),\{label:((?:\(0,[\w$.]+\)|[\w$]+)\(["`]AddToCollection["`],([\w$]+)\.length\)),children:[\w$]+\}\),([\w$]+)\.length>0&&\(0,[\w$]+\.jsx\)\([\w$.]+,\{label:((?:\(0,[\w$.]+\)|[\w$]+)\(["`]RemoveFromCollection["`],[\w$]+\.length\)),children:[\w$]+\}\),]=],
                    replace = [=[...((window.PLUGIN_LIST&&#{{self}})?.SaveStateHooks?.ContextMenuItems?.({apps:\5,rgCanAdd:\1,rgCanRemove:\6,submenu:\3,addLabel:\4,removeLabel:\7})??[\1.length>0&&(0,\2.jsx)(\3,{label:\4,children:\1}),\6.length>0&&(0,\2.jsx)(\3,{label:\7,children:\6})]),]=],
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
            find = [=[["`]library_display_icon_in_game_list["`]\);if\(![\w$]+\)return null;let [\w$]+=\(0,[\w$]+\.jsx\)\([\w$.]+,\{app:[\w$]+,eAssetType:[\w$.]+,className:[\w$]+(?:\(\)\.GameIcon)?\}\);return [\w$]+\([\w$]+\)\?]=],
            file = STEAM_UI_FILES,
            transforms = {
                {
                    match   = [=[if\(!([\w$]+)\)return null;]=],
                    replace = [=[if(!\1&&!arguments[0].ssArt)return null;]=],
                },
                {
                    match   = [=[eAssetType:([\w$.]+),className:([\w$]+(?:\(\)\.GameIcon)?)\}\)]=],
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
            find = [=[children:[\w$]+&&\(0,[\w$]+\.jsx\)\(["`]div["`],\{className:(?:[\w$]+\(\)\.ShowingReadyToPlay|`[\w-]+`|[\w$]+),children:(?:\(0,[\w$.]+\)|[\w$]+)\(["`]#GameList_View_ShowingOnlyReadyToPlay["`]\)\}\)]=],
            file = STEAM_UI_FILES,
            transforms = {
                {
                    match   = [=[children:([\w$]+)&&\(0,([\w$]+)\.jsx\)\(["`]div["`],\{className:([\w$]+\(\)\.ShowingReadyToPlay|`[\w-]+`|[\w$]+),children:((?:\(0,[\w$.]+\)|[\w$]+)\(["`]#GameList_View_ShowingOnlyReadyToPlay["`]\))\}\)]=],
                    replace = [=[children:[\1&&(0,\2.jsx)("div",{className:\3,children:\4},"ready"),(0,\2.jsx)((window.PLUGIN_LIST&&#{{self}})?.SaveStateHooks?.CoverSizePicker||(()=>null),{},"ss-cover-size")]]=],
                },
            },
        },
        -- 7) Botão de pânico no topo da lista de jogos, depois do botão de coleções (a grade).
        --    Um clique esconde os jogos adultos na hora; mostrar de novo só pelas configurações.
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
        -- 8) Aviso de linhas mudadas na lista de jogos. A Steam refaz a lista sempre que as linhas visíveis
        --    mudam, mas só redesenha: as alturas guardadas por posição ficam. Com o patch 5 as linhas de jogo
        --    e de coleção têm alturas diferentes, então a extensão refaz as alturas a partir da que mudou.
        --    Original: autorun(()=>{this.GetRowCount(),this.m_listRef.current&&...forceUpdateGrid()})
        --    Depois:   autorun(()=>{this.GetRowCount(),gameRowsChanged(this),this.m_listRef.current&&...})
        --    A Steam ainda traz uma cópia antiga desta lista num chunk, escrita como autorun((()=>{...})).
        --    O find pede autorun(()=>…: (0,x.autorun)(()=> no webpack, ot(()=> nos módulos ES, o mesmo
        --    arquivo onde o patch 5 encaixa.
        {
            find = [=[[\w$]+\)?\(\(\)=>\{this\.GetRowCount\(\),this\.m_listRef\.current&&this\.m_listRef\.current\.forceUpdateGrid\(\)\}\)\)\}componentWillUnmount\(\)]=],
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

-- "Exportar lista de jogos" (configurações da extensão): o frontend monta o CSV e chama esta função
-- (callable "save_games_csv"), porque a Biblioteca da Steam não baixa arquivos. Grava na pasta
-- Downloads do usuário (Documentos ou a pasta do usuário, se ela não existir). O nome do arquivo sai
-- daqui, com a data de hoje, e nunca do frontend: quem chamar só escolhe o conteúdo de um .csv.
-- Devolve o caminho gravado, ou "" se não deu.
local EXPORT_MAX_BYTES = 32 * 1024 * 1024

local function export_folder()
    local home = utils.getenv("USERPROFILE") or utils.getenv("HOME")
    if not home or home == "" then return nil end
    for _, name in ipairs({ "Downloads", "Documents" }) do
        local dir = fs.join(home, name)
        if fs.is_directory(dir) then return dir end
    end
    return home
end

---@ffi
---@param csv string
---@return string path
function save_games_csv(csv)
    local ok, result = pcall(function()
        if type(csv) ~= "string" or csv == "" or #csv > EXPORT_MAX_BYTES then error("conteúdo inválido") end
        local dir = export_folder()
        if not dir then error("pasta do usuário desconhecida") end
        local path = fs.join(dir, "save-state-games-" .. os.date("%Y-%m-%d") .. ".csv")
        local done, why = utils.write_file(path, csv)
        if not done then error(why or "write_file falhou") end
        return path
    end)
    if ok then
        logger:info("Save State for Steam: lista de jogos exportada")
        return result
    end
    logger:warn("Save State for Steam: não deu para exportar a lista de jogos: " .. tostring(result))
    return ""
end

-- Notas de 0 a 100 (chip "Nota" na página do jogo): ficam em
-- <Steam>/millennium/config/save-state-steam/scores.json, fora do perfil do navegador da Steam,
-- que pode ser apagado junto com o cache. O frontend lê ao carregar e grava o arquivo inteiro a cada
-- mudança. Ler com erro é diferente de não ter arquivo: o frontend trava a edição para não sobrescrever.
local SCORES_MAX_BYTES = 8 * 1024 * 1024

local function data_path(name)
    return fs.join(millennium.steam_path(), "millennium", "config", "save-state-steam", name)
end

local function scores_path()
    return data_path("scores.json")
end

-- Grava ao lado e troca: uma falha no meio não deixa o arquivo pela metade.
local function write_data(path, text)
    local dir = fs.parent_path(path)
    if not fs.exists(dir) then fs.create_directories(dir) end
    local tmp = path .. ".tmp"
    local done, why = utils.write_file(tmp, text)
    if not done then error(why or "write_file falhou") end
    if not fs.rename(tmp, path) then
        local direct, why2 = utils.write_file(path, text)
        fs.remove(tmp)
        if not direct then error(why2 or "não deu para trocar o arquivo") end
    end
end

---@ffi
---@return string json
function load_scores()
    local path = scores_path()
    if not fs.exists(path) then return "" end -- primeiro uso
    local text, why = utils.read_file(path)
    if not text then error("não deu para ler as notas: " .. tostring(why)) end
    return text
end

---@ffi
---@param json string
---@return boolean ok
function save_scores(json)
    local ok, err = pcall(function()
        if type(json) ~= "string" or json:sub(1, 1) ~= "{" or #json > SCORES_MAX_BYTES then error("conteúdo inválido") end
        write_data(scores_path(), json)
    end)
    if not ok then logger:warn("Save State for Steam: não deu para salvar as notas: " .. tostring(err)) end
    return ok
end

-- Sincronizar as notas com o Save State (savestate.gg). O frontend decide o que muda; daqui saem só as
-- chamadas, porque a chave desta conexão fica neste lado: ela é gravada em account.json, vai apenas
-- para o endereço em que foi criada e nunca chega ao JavaScript da Steam nem ao log.
--
-- Cada chamada segura só o Lua deste plugin (a Steam continua), uma por vez: por isso o limite curto.
local SITE = "https://savestate.gg"
local HTTP_TIMEOUT = 8
local ANSWER_MAX_BYTES = 8 * 1024 * 1024

-- O segredo do pedido em andamento: com ele se busca a resposta do código mostrado na tela.
local pending_secret = nil

-- Para testar com o site rodando neste PC. Nenhum outro endereço é aceito.
local function site()
    local other = utils.getenv("SAVE_STATE_URL")
    if other and other:match("^http://localhost:%d+$") then return other end
    return SITE
end

local function read_json(path)
    if not fs.exists(path) then return nil end
    local text = utils.read_file(path)
    if not text then return nil end
    local ok, value = pcall(require("json").decode, text)
    if ok and type(value) == "table" then return value end
    return nil
end

local function account()
    local saved = read_json(data_path("account.json"))
    if not saved or type(saved.key) ~= "string" or saved.site ~= site() then return nil end
    return saved
end

local function forget_account()
    local path = data_path("account.json")
    if fs.exists(path) then fs.remove(path) end
end

-- Devolve o status HTTP e o corpo. 0: sem resposta.
local function request(method, path, body, key)
    local ok, status, text = pcall(function()
        local headers = { ["Accept"] = "application/json" }
        if body then headers["Content-Type"] = "application/json" end
        if key then headers["Authorization"] = "Bearer " .. key end
        local res = require("http").request(site() .. path, {
            method = method, data = body, headers = headers, timeout = HTTP_TIMEOUT, user_agent = "save-state-steam",
        })
        if not res then return 0, "" end
        return math.floor(tonumber(res.status) or 0), res.body or ""
    end)
    if not ok then
        logger:warn("Save State for Steam: a chamada ao Save State falhou")
        return 0, ""
    end
    return status, text
end

-- O corpo segue como veio, e só se parecer JSON: uma página de login do Wi-Fi não serve.
-- A conexão só é apagada quando é o próprio Save State que a recusa.
local function answer(status, body)
    if status == 401 then
        if type(body) == "string" and body:find("not-connected", 1, true) then forget_account() else status = 0 end
    end
    if type(body) ~= "string" or #body > ANSWER_MAX_BYTES or not body:match("^%s*{") or not body:match("}%s*$") then body = "null" end
    return '{"status":' .. string.format("%d", status) .. ',"body":' .. body .. "}"
end

local NOT_CONNECTED = '{"status":401,"body":null}'

local function computer_name()
    local name = utils.getenv("COMPUTERNAME") or utils.getenv("HOSTNAME")
    if (not name or name == "") and fs.exists("/etc/hostname") then name = utils.read_file("/etc/hostname") end
    name = (name or ""):gsub("[%c\128-\255]", ""):match("^%s*(.-)%s*$"):sub(1, 60)
    return name ~= "" and name or "PC"
end

--- Quem está conectado, sem a chave.
---@ffi
---@return string json
function sync_account()
    local saved = account()
    if not saved then return '{"connected":false}' end
    return require("json").encode({ connected = true, name = tostring(saved.name or "") })
end

--- Pede um código. O segredo que o acompanha fica aqui.
---@ffi
---@return string json
function sync_connect()
    pending_secret = nil
    local json = require("json")
    local status, body = request("POST", "/api/v1/steam/connect", json.encode({ computer = computer_name(), privateGames = true, bothWays = true }))
    if status ~= 200 then return answer(status, nil) end
    local ok, asked = pcall(json.decode, body)
    if not ok or type(asked) ~= "table" or type(asked.secret) ~= "string" then return answer(0, nil) end
    pending_secret = asked.secret
    return answer(200, json.encode({ code = asked.code, expiresIn = asked.expiresIn, interval = asked.interval, site = site() }))
end

--- O que foi respondido no site. Permitido: grava a chave e devolve só o estado e o nome.
---@ffi
---@return string json
function sync_connect_answer()
    if not pending_secret then return answer(200, '{"state":"expired"}') end
    local json = require("json")
    local status, body = request("POST", "/api/v1/steam/connect/answer", json.encode({ secret = pending_secret }))
    if status ~= 200 then return answer(status, nil) end
    local ok, got = pcall(json.decode, body)
    if not ok or type(got) ~= "table" or type(got.state) ~= "string" then return answer(0, nil) end
    if got.state == "waiting" then return answer(200, '{"state":"waiting"}') end
    pending_secret = nil
    if got.state ~= "connected" then return answer(200, json.encode({ state = got.state })) end
    local name = type(got.account) == "table" and tostring(got.account.name or "") or ""
    local previous = account() -- já conectado, permitiu mais uma vez: a chave nova toma o lugar desta
    local saved, why = pcall(function()
        write_data(data_path("account.json"), json.encode({ site = site(), key = got.key, name = name }))
    end)
    if not saved then
        logger:warn("Save State for Steam: não deu para guardar a conexão: " .. tostring(why))
        request("DELETE", "/api/v1/steam/connection", nil, got.key) -- a chave é entregue uma vez só
        return answer(200, '{"state":"not-saved"}')
    end
    if previous then request("DELETE", "/api/v1/steam/connection", nil, previous.key) end
    return answer(200, json.encode({ state = "connected", name = name }))
end

--- Apaga a chave deste PC e avisa o Save State. true: ele confirmou.
---@ffi
---@return boolean told
function sync_disconnect()
    pending_secret = nil
    local saved = account()
    if not saved then
        forget_account()
        return true
    end
    local status = request("DELETE", "/api/v1/steam/connection", nil, saved.key)
    forget_account()
    return status == 200 or status == 401
end

--- As notas no Save State. since: a versão já lida, ou -1 para ler tudo.
---@ffi
---@param since number
---@return string json
function sync_read(since)
    local saved = account()
    if not saved then return NOT_CONNECTED end
    local path = "/api/v1/steam/scores"
    if since >= 0 then path = path .. "?since=" .. string.format("%d", since) end
    return answer(request("GET", path, nil, saved.key))
end

--- Notas dadas na Steam.
---@ffi
---@param changes string
---@return string json
function sync_send(changes)
    local saved = account()
    if not saved then return NOT_CONNECTED end
    if type(changes) ~= "string" or changes:sub(1, 1) ~= "{" then return answer(0, nil) end
    return answer(request("POST", "/api/v1/steam/scores", changes, saved.key))
end

--- Os jogos privados no Save State. since: a versão já lida, ou -1 para ler tudo.
---@ffi
---@param since number
---@return string json
function sync_private_read(since)
    local saved = account()
    if not saved then return NOT_CONNECTED end
    local path = "/api/v1/steam/private"
    if since >= 0 then path = path .. "?since=" .. string.format("%d", since) end
    return answer(request("GET", path, nil, saved.key))
end

--- O que a pessoa fez na Steam com os jogos privados e arquivados, e o pedido de esconder ou mostrar.
---@ffi
---@param changes string
---@return string json
function sync_private_send(changes)
    local saved = account()
    if not saved then return NOT_CONNECTED end
    if type(changes) ~= "string" or changes:sub(1, 1) ~= "{" then return answer(0, nil) end
    return answer(request("POST", "/api/v1/steam/private", changes, saved.key))
end

--- O que o plugin colocou em Ocultos e o que tirou. Devolve tudo o que os PCs desta conta colocaram.
---@ffi
---@param notes string
---@return string json
function sync_hidden(notes)
    local saved = account()
    if not saved then return NOT_CONNECTED end
    if type(notes) ~= "string" or notes:sub(1, 1) ~= "{" then return answer(0, nil) end
    return answer(request("POST", "/api/v1/steam/hidden", notes, saved.key))
end

--- O que o frontend sabe da última sincronização (sync.json). "": nada ainda.
---@ffi
---@return string json
function load_sync()
    local path = data_path("sync.json")
    if not fs.exists(path) then return "" end
    return utils.read_file(path) or ""
end

---@ffi
---@param json string
---@return boolean ok
function save_sync(json)
    local ok, err = pcall(function()
        if type(json) ~= "string" or json:sub(1, 1) ~= "{" or #json > SCORES_MAX_BYTES then error("conteúdo inválido") end
        write_data(data_path("sync.json"), json)
    end)
    if not ok then logger:warn("Save State for Steam: não deu para salvar a sincronização: " .. tostring(err)) end
    return ok
end

--- Uma cópia das notas antes da primeira sincronização. true também quando ainda não há notas.
---@ffi
---@return boolean ok
function backup_scores()
    local ok, err = pcall(function()
        if not fs.exists(scores_path()) then return end
        local text, why = utils.read_file(scores_path())
        if not text then error(why or "read_file falhou") end
        write_data(data_path("scores-before-sync-" .. os.date("%Y-%m-%d-%H%M%S") .. ".json"), text)
    end)
    if not ok then logger:warn("Save State for Steam: não deu para copiar as notas: " .. tostring(err)) end
    return ok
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
