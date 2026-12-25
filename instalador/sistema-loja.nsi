; INSTALADOR DE UM ARQUIVO SÓ do Sistema da Loja (trazido do Jabá em 25/12/2026). Não rode à mão: quem monta é o gerar-exe.js.
; O .exe leva o pacote inteiro, abre um assistente em português, chama o instalar.js (que faz o trabalho e desfaz se falhar)
; e termina oferecendo abrir o sistema. O cliente não precisa de mais nada.
; Se o computador já tem o sistema, o mesmo .exe ATUALIZA (chama o atualizar.js: cópia de segurança, troca, confere, volta se falhar).
Unicode true
!include "MUI2.nsh"
!include "x64.nsh"

!define PRODUTO "Sistema da Loja"
Name "${PRODUTO}"
OutFile "${SAIDA}"
SetCompressor /SOLID lzma
SetCompressorDictSize 24
!ifdef ENSAIO
  RequestExecutionLevel user
!else
  RequestExecutionLevel admin
!endif
BrandingText "${PRODUTO} ${VERSAO}"
ShowInstDetails show
!define MUI_ABORTWARNING

!ifdef ENSAIO
  !define ALVO "${ENSAIO_DESTINO}"
!else
  !define ALVO "C:\SistemaLoja"
!endif
Var Atualizando
Var Botao
Var TituloInicio
Var TextoInicio
Var TituloAndamento
Var TituloFim
Var TextoFim

!define MUI_WELCOMEPAGE_TITLE "$TituloInicio"
!define MUI_WELCOMEPAGE_TEXT "$TextoInicio"
!define MUI_PAGE_CUSTOMFUNCTION_SHOW BotaoInstalar
!insertmacro MUI_PAGE_WELCOME

!define MUI_PAGE_HEADER_TEXT "$TituloAndamento"
!define MUI_PAGE_HEADER_SUBTEXT "Aguarde. Não desligue o computador."
!define MUI_INSTFILESPAGE_ABORTHEADER_TEXT "Não foi possível concluir"
!define MUI_INSTFILESPAGE_ABORTHEADER_SUBTEXT "Veja a mensagem e o relatório na Área de Trabalho."
!insertmacro MUI_PAGE_INSTFILES

!define MUI_FINISHPAGE_TITLE "$TituloFim"
!define MUI_FINISHPAGE_TEXT "$TextoFim"
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_TEXT "Abrir o ${PRODUTO} agora"
!define MUI_FINISHPAGE_RUN_FUNCTION Abrir
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_LANGUAGE "PortugueseBR"

VIProductVersion "${VERSAO_NUM}"
VIAddVersionKey /LANG=${LANG_PORTUGUESEBR} "ProductName" "${PRODUTO}"
VIAddVersionKey /LANG=${LANG_PORTUGUESEBR} "FileDescription" "Instalador do ${PRODUTO}"
VIAddVersionKey /LANG=${LANG_PORTUGUESEBR} "CompanyName" "${PRODUTO}"
VIAddVersionKey /LANG=${LANG_PORTUGUESEBR} "LegalCopyright" "${PRODUTO}"
VIAddVersionKey /LANG=${LANG_PORTUGUESEBR} "FileVersion" "${VERSAO}"
VIAddVersionKey /LANG=${LANG_PORTUGUESEBR} "ProductVersion" "${VERSAO}"

Function BotaoInstalar
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:$Botao"
FunctionEnd

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "O ${PRODUTO} precisa do Windows de 64 bits." /SD IDOK
    Abort
  ${EndIf}
  System::Call 'kernel32::CreateMutex(p 0, i 0, t "SistemaLojaInstalador") p .r1 ?e'
  Pop $R0
  ${If} $R0 != 0
    MessageBox MB_ICONEXCLAMATION "O instalador do ${PRODUTO} já está aberto." /SD IDOK
    Abort
  ${EndIf}
  ; app-anterior sem app = atualização que parou no meio: também é atualização (atualizar.js desfaz e refaz)
  ${If} ${FileExists} "${ALVO}\app\api\.env"
  ${OrIf} ${FileExists} "${ALVO}\app-anterior\api\.env"
    StrCpy $Atualizando "1"
    StrCpy $Botao "&Atualizar"
    StrCpy $TituloInicio "Atualização do ${PRODUTO}"
    StrCpy $TextoInicio "O ${PRODUTO} já está neste computador. Este assistente atualiza o programa e mantém os seus dados.$\r$\n$\r$\nAntes de mexer ele faz uma cópia de segurança. Faça fora do horário de atendimento.$\r$\n$\r$\nClique em Atualizar para começar."
    StrCpy $TituloAndamento "Atualizando o ${PRODUTO}"
    StrCpy $TituloFim "${PRODUTO} atualizado"
    StrCpy $TextoFim "Pronto. Os seus dados foram mantidos.$\r$\n$\r$\nSe o sistema estava aberto, feche e abra de novo pelo atalho ${PRODUTO}."
  ${Else}
    StrCpy $Atualizando "0"
    StrCpy $Botao "&Instalar"
    StrCpy $TituloInicio "Instalação do ${PRODUTO}"
    StrCpy $TextoInicio "Este assistente instala o sistema completo neste computador: programa, banco de dados e cópia de segurança automática.$\r$\n$\r$\nNão precisa instalar mais nada. Leva alguns minutos.$\r$\n$\r$\nClique em Instalar para começar."
    StrCpy $TituloAndamento "Instalando o ${PRODUTO}"
    StrCpy $TituloFim "${PRODUTO} instalado"
    StrCpy $TextoFim "Pronto. O atalho ${PRODUTO} está na Área de Trabalho.$\r$\n$\r$\nNa primeira vez ele pede o nome da loja, os tamanhos que você vende e o seu PIN."
  ${EndIf}
FunctionEnd

Section
  SetShellVarContext all
  InitPluginsDir
  DetailPrint "Preparando os arquivos..."
  SetDetailsPrint none
  SetOutPath "$PLUGINSDIR\pacote"
  File /r "${PACOTE}\*.*"
  SetDetailsPrint both
  ${If} $Atualizando == "1"
    DetailPrint "Atualizando o sistema (os dados são mantidos)..."
!ifdef ENSAIO
    nsExec::ExecToLog '"$PLUGINSDIR\pacote\runtime\node.exe" "$PLUGINSDIR\pacote\atualizar.js" --simples --relatorio "$PLUGINSDIR\relatorio.txt" --ensaio --destino "${ENSAIO_DESTINO}"'
!else
    nsExec::ExecToLog '"$PLUGINSDIR\pacote\runtime\node.exe" "$PLUGINSDIR\pacote\atualizar.js" --simples --relatorio "$PLUGINSDIR\relatorio.txt"'
!endif
  ${Else}
    DetailPrint "Instalando o sistema..."
!ifdef ENSAIO
    nsExec::ExecToLog '"$PLUGINSDIR\pacote\runtime\node.exe" "$PLUGINSDIR\pacote\instalar.js" --simples --sem-abrir --relatorio "$PLUGINSDIR\relatorio.txt" --ensaio --destino "${ENSAIO_DESTINO}" --porta 3994 --porta-banco 5498'
!else
    nsExec::ExecToLog '"$PLUGINSDIR\pacote\runtime\node.exe" "$PLUGINSDIR\pacote\instalar.js" --simples --sem-abrir --relatorio "$PLUGINSDIR\relatorio.txt"'
!endif
  ${EndIf}
  Pop $0
  SetOutPath "$TEMP"
!ifdef ENSAIO
  CopyFiles /SILENT "$PLUGINSDIR\relatorio.txt" "${ENSAIO_RELATORIO}"
!endif
  ${If} $Atualizando == "1"
  ${AndIf} $0 == "5"
    StrCpy $TituloFim "Nada para atualizar"
    StrCpy $TextoFim "Este computador já está nesta versão (ou numa mais nova). Nada foi alterado."
  ${ElseIf} $0 != "0"
!ifndef ENSAIO
    CopyFiles /SILENT "$PLUGINSDIR\relatorio.txt" "$DESKTOP\Sistema-Loja-relatorio.txt"
!endif
    ${If} $Atualizando == "1"
    ${AndIf} $0 != "1"
    ${AndIf} $0 != "3"
      MessageBox MB_ICONSTOP "A atualização falhou e o sistema não voltou sozinho.$\r$\n$\r$\nChame o suporte e envie o arquivo Sistema-Loja-relatorio.txt, que está na Área de Trabalho. Não apague nada." /SD IDOK
    ${Else}
      MessageBox MB_ICONSTOP "Não foi possível concluir. O computador ficou como estava.$\r$\n$\r$\nO arquivo Sistema-Loja-relatorio.txt, na Área de Trabalho, diz o motivo. Envie esse arquivo (ou uma foto desta tela) ao suporte." /SD IDOK
    ${EndIf}
    SetErrorLevel 2
    Abort "Não concluído."
  ${EndIf}
  DetailPrint "Pronto."
SectionEnd

Function Abrir
  SetShellVarContext all
  ; pelo explorer, pra o sistema abrir como usuário comum (e não como administrador)
  ${If} ${FileExists} "$DESKTOP\${PRODUTO}.lnk"
    Exec '"$WINDIR\explorer.exe" "$DESKTOP\${PRODUTO}.lnk"'
  ${Else}
    Exec '"$WINDIR\explorer.exe" "$DESKTOP\${PRODUTO}.url"'
  ${EndIf}
FunctionEnd
