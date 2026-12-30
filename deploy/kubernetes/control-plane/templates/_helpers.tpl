{{- define "flywheel.labels" -}}
app.kubernetes.io/name: flywheel
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}
{{- define "flywheel.dist" -}}/opt/flywheel/node_modules/@hindsightai/flywheel/dist{{- end }}
{{- define "flywheel.serverEnv" -}}
- name: FLYWHEEL_DEPLOYED_IMAGE
  value: {{ .root.Values.image | quote }}
- name: FLYWHEEL_PROCESS_ROLE
  value: {{ .role | quote }}
- name: NODE_ENV
  value: production
- name: FLYWHEEL_SERVER_HOST
  value: "0.0.0.0"
- name: FLYWHEEL_SERVER_PORT
  value: "4800"
- name: FLYWHEEL_INSTANCE_DIR
  value: /instance
- name: FLYWHEEL_SHARED_ASSET_DIR
  value: /instance/assets
- name: FLYWHEEL_MIGRATIONS_DIR
  value: {{ include "flywheel.dist" .root }}/migrations
- name: FLYWHEEL_AGENT_MCP_BIN
  value: {{ include "flywheel.dist" .root }}/agent-mcp.js
- name: FLYWHEEL_AGENT_API_URL
  value: http://{{ .root.Release.Name }}-api:4800
- name: FLYWHEEL_WEB_URL
  value: {{ .root.Values.publicUrl | quote }}
- name: FLYWHEEL_PUBLIC_URL
  value: {{ .root.Values.publicUrl | quote }}
- name: FLYWHEEL_HINDSIGHT_URL
  value: {{ .root.Values.memoryUrl | quote }}
{{- if .root.Values.browser.enabled }}
- name: FLYWHEEL_BROWSER_RELAY_URL
  value: http://{{ .root.Release.Name }}-browser:9222
{{- end }}
{{- if .root.Values.smokeMode }}
- name: FLYWHEEL_HINDSIGHT_MODE
  value: fake
- name: FLYWHEEL_FAKE_ADAPTER
  value: "1"
{{- end }}
{{- end }}
