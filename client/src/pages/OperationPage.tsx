import { FormEvent, ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import {
  archiveJobRole,
  archiveSector,
  fetchCanArchive,
  createActivity,
  createEstablishment,
  comAvisoDeEquivalente,
  createJobRole,
  removeJobRoleAlias,
  createSector,
  moveJobRole,
  updateJobRole,
  updateSector,
  fetchActivities,
  fetchEstablishments,
  fetchJobRoles,
  fetchSectors,
  type Activity,
  type Establishment,
  type JobRole,
  type Sector,
} from "@/api/operation";
import { Button } from "@/components/Button";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { canCopyBetweenUnits, cuidaDaFilial, useModuleAccess } from "@/lib/module-access";
import { useAuth } from "@/auth/AuthContext";
import { CopiarDeOutraFilial } from "./CopiarDeOutraFilial";
import { CboDaFuncao } from "./CboDaFuncao";
import "@/components/form.css";
import "./operation.css";
import { LoadingState } from "@/components/LoadingState";
import { ActivityCard, EstablishmentCard, NameActions } from "./OperationEditors";
import { ApelidosDaFuncao } from "./ApelidosDaFuncao";
import { AjudaSolta, ComAjuda, RotuloDoCampo, useAjuda } from "@/components/Ajuda";
import type { ChaveDeAjuda } from "@/lib/ajuda";
import { FuncoesDaFilial } from "./FuncoesDaFilial";

function Column({
  title,
  hint,
  children,
}: {
  title: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <section className="op-column">
      <header>
        <h2>{title}</h2>
        <p className="muted">{hint}</p>
      </header>
      {children}
    </section>
  );
}

function PickerItem({
  selected,
  title,
  meta,
  onSelect,
}: {
  selected: boolean;
  title: string;
  meta?: string;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      className={`op-picker${selected ? " is-selected" : ""}`}
      aria-pressed={selected}
      onClick={onSelect}
    >
      <span className="op-picker-title">{title}</span>
      {meta && <span className="op-picker-meta muted">{meta}</span>}
    </button>
  );
}

function QuickAdd({
  label,
  placeholder,
  disabled,
  ajuda: chave,
  onCreate,
}: {
  label: string;
  placeholder: string;
  disabled?: boolean;
  ajuda?: ChaveDeAjuda;
  onCreate: (name: string) => Promise<void>;
}) {
  const ajuda = useAjuda(chave);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length < 2) {
      setError("Informe ao menos 2 caracteres.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onCreate(trimmed);
      setName("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao salvar");
    } finally {
      setSaving(false);
    }
  }

  if (disabled) return null;

  return (
    <form className="op-quick-add" onSubmit={onSubmit}>
      <label className="form-field">
        <RotuloDoCampo ajuda={ajuda}>{label}</RotuloDoCampo>
        <div className="op-quick-row">
          <input
            {...ajuda.campo}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={placeholder}
            disabled={saving}
          />
          {/* "Add" não é palavra de quem usa a tela. [B2-1-J] */}
          <Button type="submit" variant="secondary" disabled={saving}>
            {saving ? "Salvando…" : "+ Adicionar"}
          </Button>
        </div>
      </label>
      {error && <p className="form-error">{error}</p>}
    </form>
  );
}

export function OperationPage() {
  const { canWrite: canEdit } = useModuleAccess("operacao");
  /* Remover apelido do cargo: Operação e Conta, como criar pela planilha. [C6-4] */
  const { canWrite: editaConta } = useModuleAccess("conta");
  const removeApelido = canEdit && editaConta;
  /* Copiar a estrutura de outra filial: Master, SST, RH e Gerente geral. [C3-8] */
  const { user } = useAuth();
  const podeCopiar = canCopyBetweenUnits(user?.permission);
  /* Criar, arquivar e os dados cadastrais da filial: Master, Dono, RH e Gerente geral. [C6-11] */
  const editaFilial = canEdit && cuidaDaFilial(user?.permission);

  const [establishments, setEstablishments] = useState<Establishment[]>([]);
  const [sectors, setSectors] = useState<Sector[]>([]);
  const [jobRoles, setJobRoles] = useState<JobRole[]>([]);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [establishmentId, setEstablishmentId] = useState<string | null>(null);
  const [sectorId, setSectorId] = useState<string | null>(null);
  /* "Por setor" (as colunas) ou "Todas as funções" da filial numa tabela. */
  const [visao, setVisao] = useState<"setor" | "funcoes">("setor");

  const [activityName, setActivityName] = useState("");
  const [activityDescription, setActivityDescription] = useState("");
  const [activityJobRoleIds, setActivityJobRoleIds] = useState<string[]>([]);
  const [activitySaving, setActivitySaving] = useState(false);
  const [activityError, setActivityError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const [est, sec, jobs, acts] = await Promise.all([
      fetchEstablishments(),
      fetchSectors(),
      fetchJobRoles(),
      fetchActivities(),
    ]);
    setEstablishments(est.establishments);
    setSectors(sec.sectors);
    setJobRoles(jobs.job_roles);
    setActivities(acts.activities);
    setEstablishmentId((current) => {
      if (current && est.establishments.some((e) => e.id === current)) {
        return current;
      }
      return est.establishments[0]?.id ?? null;
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    reload()
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Falha ao carregar");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reload]);

  const visibleSectors = useMemo(
    () =>
      establishmentId
        ? sectors.filter((s) => s.establishmentId === establishmentId)
        : [],
    [sectors, establishmentId],
  );

  const [movendo, setMovendo] = useState<string | null>(null);

  const visibleJobRoles = useMemo(
    () => (sectorId ? jobRoles.filter((j) => j.sectorId === sectorId) : []),
    [jobRoles, sectorId],
  );

  /*
    Troca a função de lugar e recarrega: a ordem nova vem do servidor, que é
    quem decide o empate. [S1-I]
  */
  async function onMove(id: string, para: "cima" | "baixo") {
    setMovendo(id);
    setError(null);
    try {
      await moveJobRole(id, para);
      await reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Falha ao mudar a ordem");
    } finally {
      setMovendo(null);
    }
  }

  const visibleActivities = useMemo(
    () => (sectorId ? activities.filter((a) => a.sectorId === sectorId) : []),
    [activities, sectorId],
  );

  useEffect(() => {
    if (!sectorId || !visibleSectors.some((s) => s.id === sectorId)) {
      setSectorId(visibleSectors[0]?.id ?? null);
    }
  }, [visibleSectors, sectorId]);

  useEffect(() => {
    setActivityJobRoleIds([]);
  }, [sectorId]);

  const selectedEstablishment = establishments.find((e) => e.id === establishmentId) ?? null;
  const selectedSector = visibleSectors.find((s) => s.id === sectorId) ?? null;

  async function onCreateActivity(e: FormEvent) {
    e.preventDefault();
    if (!establishmentId || !sectorId) return;
    const trimmed = activityName.trim();
    if (trimmed.length < 2) {
      setActivityError("Informe ao menos 2 caracteres.");
      return;
    }
    // É da descrição que sai o perigo. [S1-J]
    if (!activityDescription.trim()) {
      setActivityError("Descreva a atividade: o que a pessoa faz, com o quê e onde.");
      return;
    }
    setActivitySaving(true);
    setActivityError(null);
    try {
      await createActivity({
        establishmentId,
        sectorId,
        name: trimmed,
        description: activityDescription.trim(),
        jobRoleIds: activityJobRoleIds,
      });
      setActivityName("");
      setActivityDescription("");
      setActivityJobRoleIds([]);
      await reload();
    } catch (err) {
      setActivityError(err instanceof Error ? err.message : "Falha ao salvar");
    } finally {
      setActivitySaving(false);
    }
  }

  if (loading) return <LoadingState label="Carregando operação…" />;
  if (error) {
    return (
      <p className="page-error" role="alert">
        {error}
      </p>
    );
  }

  return (
    <div>
      <PageHeader
        title="Operação"
        description="Mapa da empresa: estabelecimento → setor → função → atividade. É a base do inventário de riscos."
      />

      {canEdit && establishments.length > 0 && (
        <div className="op-view-toggle" role="group" aria-label="Como ver">
          <button
            type="button"
            className={`filter-toggle${visao === "setor" ? " is-active" : ""}`}
            aria-pressed={visao === "setor"}
            onClick={() => setVisao("setor")}
          >
            Por setor
          </button>
          <button
            type="button"
            className={`filter-toggle${visao === "funcoes" ? " is-active" : ""}`}
            aria-pressed={visao === "funcoes"}
            onClick={() => setVisao("funcoes")}
          >
            Todas as funções
          </button>
        </div>
      )}

      {canEdit && visao === "funcoes" && establishments.length > 0 ? (
        <FuncoesDaFilial
          establishments={establishments}
          establishmentId={establishmentId}
          onEstablishment={setEstablishmentId}
          onIrAoSetor={(id) => {
            /* A tabela pode ter arquivado uma função: a visão por setor recarrega. */
            void reload().then(() => {
              setSectorId(id);
              setVisao("setor");
            });
          }}
        />
      ) : establishments.length === 0 ? (
        <EmptyState
          title="Nenhum estabelecimento"
          description="Comece cadastrando o local onde o trabalho acontece."
          action={
            editaFilial ? (
              <QuickAdd
                label="Novo estabelecimento"
                ajuda="operacao.estabelecimento_nome"
                placeholder="Ex.: Planta Americana"
                onCreate={async (name) => {
                  await createEstablishment(name);
                  await reload();
                }}
              />
            ) : undefined
          }
        />
      ) : (
        <div className="op-grid">
          <Column
            title="Estabelecimentos"
            hint="Unidade física da empresa."
          >
            <div className="op-list">
              {establishments.map((e) => (
                <PickerItem
                  key={e.id}
                  selected={e.id === establishmentId}
                  title={e.name}
                  meta={e.address ?? undefined}
                  onSelect={() => {
                    setEstablishmentId(e.id);
                    setSectorId(null);
                  }}
                />
              ))}
            </div>
            {selectedEstablishment && (
              <EstablishmentCard
                key={selectedEstablishment.id}
                establishment={selectedEstablishment}
                canEdit={canEdit}
                editaCadastro={editaFilial}
                onChanged={reload}
              />
            )}
            {selectedEstablishment && podeCopiar && (
              <CopiarDeOutraFilial
                key={`copia-${selectedEstablishment.id}`}
                destino={selectedEstablishment}
                filiais={establishments}
                onCopied={reload}
              />
            )}
            {editaFilial && (
              <QuickAdd
                label="Novo estabelecimento"
                ajuda="operacao.estabelecimento_nome"
                placeholder="Nome do local"
                onCreate={async (name) => {
                  await createEstablishment(name);
                  await reload();
                }}
              />
            )}
          </Column>

          <Column title="Setores" hint="Áreas dentro do estabelecimento.">
            {!establishmentId ? (
              <p className="muted">Selecione um estabelecimento.</p>
            ) : (
              <>
                <div className="op-list">
                  {visibleSectors.length === 0 && (
                    <p className="muted">Nenhum setor neste local.</p>
                  )}
                  {visibleSectors.map((s) => (
                    <PickerItem
                      key={s.id}
                      selected={s.id === sectorId}
                      title={s.name}
                      onSelect={() => setSectorId(s.id)}
                    />
                  ))}
                </div>
                {selectedSector && (
                  <NameActions
                    key={selectedSector.id}
                    tipo="sector"
                    name={selectedSector.name}
                    canEdit={canEdit}
                    onRename={async (name) => {
                      await updateSector(selectedSector.id, { name });
                      await reload();
                    }}
                    onCheckArchive={() => fetchCanArchive("sectors", selectedSector.id)}
                    onArchive={async () => {
                      await archiveSector(selectedSector.id);
                      await reload();
                    }}
                  />
                )}
                {canEdit && (
                  <QuickAdd
                    label="Novo setor"
                    placeholder="Ex.: Produção"
                    onCreate={async (name) => {
                      await createSector(establishmentId, name);
                      await reload();
                    }}
                  />
                )}
              </>
            )}
          </Column>

          <Column
            title="Funções"
            hint={
              canEdit
                ? "Cargos que atuam no setor. A ordem é sua: use ↑ e ↓ para deixar as parecidas juntas."
                : "Cargos que atuam no setor."
            }
          >
            {!sectorId ? (
              <p className="muted">Selecione um setor.</p>
            ) : (
              <>
                <div className="op-list">
                  {visibleJobRoles.length === 0 && (
                    <p className="muted">Nenhuma função neste setor.</p>
                  )}
                  {visibleJobRoles.map((j, i) => (
                    <div key={j.id} className="op-job">
                      <div className="op-job-head">
                        <span className="op-picker-title">{j.name}</span>
                        {/*
                          A ordem era a de criação e não se mexia: o cargo
                          novo ia para o fim, longe do parecido. [S1-I]
                        */}
                        {canEdit && visibleJobRoles.length > 1 && (
                          <span className="op-job-order">
                            <Button
                              type="button"
                              size="compact"
                              variant="ghost"
                              disabled={i === 0 || movendo !== null}
                              aria-label={`Subir ${j.name}`}
                              title="Subir na lista"
                              onClick={() => onMove(j.id, "cima")}
                            >
                              ↑
                            </Button>
                            <Button
                              type="button"
                              size="compact"
                              variant="ghost"
                              disabled={
                                i === visibleJobRoles.length - 1 ||
                                movendo !== null
                              }
                              aria-label={`Descer ${j.name}`}
                              title="Descer na lista"
                              onClick={() => onMove(j.id, "baixo")}
                            >
                              ↓
                            </Button>
                          </span>
                        )}
                      </div>
                      <CboDaFuncao
                        nome={j.name}
                        cbo2002={j.cbo2002}
                        cbo94={j.cbo94}
                        canEdit={canEdit}
                        onSave={async (cbo) => {
                          await updateJobRole(j.id, cbo);
                          await reload();
                        }}
                      />
                      <ApelidosDaFuncao
                        funcao={j.name}
                        apelidos={j.aliases ?? []}
                        podeRemover={removeApelido}
                        onRemover={async (aliasId) => {
                          await removeJobRoleAlias(j.id, aliasId);
                          await reload();
                        }}
                      />
                      <NameActions
                        tipo="job_role"
                        name={j.name}
                        canEdit={canEdit}
                        onRename={async (name) => {
                          await comAvisoDeEquivalente(
                            (confirmar) =>
                              updateJobRole(j.id, confirmar ? { name, confirmar_equivalente: true } : { name }),
                            "O nome não foi trocado.",
                          );
                          await reload();
                        }}
                        onCheckArchive={() => fetchCanArchive("job-roles", j.id)}
                        onArchive={async () => {
                          await archiveJobRole(j.id);
                          await reload();
                        }}
                      />
                    </div>
                  ))}
                </div>
                {canEdit && (
                  <QuickAdd
                    label="Nova função"
                    ajuda="operacao.nova_funcao"
                    placeholder="Ex.: Operador"
                    onCreate={async (name) => {
                      await comAvisoDeEquivalente(
                        (confirmar) => createJobRole(sectorId, name, confirmar),
                        "Nada foi criado.",
                      );
                      await reload();
                    }}
                  />
                )}
              </>
            )}
          </Column>

          <Column
            title="Atividades"
            hint="O que as pessoas fazem — base dos perigos."
          >
            {!sectorId ? (
              <p className="muted">Selecione um setor.</p>
            ) : (
              <>
                <div className="op-list">
                  {visibleActivities.length === 0 && (
                    <p className="muted">Nenhuma atividade neste setor.</p>
                  )}
                  {visibleActivities.map((a) => (
                    <ActivityCard
                      key={a.id}
                      activity={a}
                      jobRoles={visibleJobRoles}
                      canEdit={canEdit}
                      onChanged={reload}
                    />
                  ))}
                </div>
                {canEdit && (
                  <form className="op-quick-add" onSubmit={onCreateActivity}>
                    <label className="form-field">
                      Nova atividade
                      <input
                        value={activityName}
                        onChange={(e) => setActivityName(e.target.value)}
                        placeholder="Ex.: Usinar eixo"
                        disabled={activitySaving}
                      />
                    </label>
                    <ComAjuda chave="operacao.atividade_como">
                      {(aj) => (
                        <label className="form-field">
                          <RotuloDoCampo ajuda={aj}>Como é feita</RotuloDoCampo>
                          <textarea
                            {...aj.campo}
                            placeholder="O que a pessoa faz, com o quê e onde"
                            value={activityDescription}
                            onChange={(e) => setActivityDescription(e.target.value)}
                            disabled={activitySaving}
                          />
                        </label>
                      )}
                    </ComAjuda>
                    {visibleJobRoles.length > 0 && (
                      <fieldset className="op-jobs" aria-label="Quem executa">
                        <legend className="muted">
                          Quem executa <AjudaSolta chave="operacao.atividade_quem_executa" rotulo="Quem executa" />
                        </legend>
                        {visibleJobRoles.map((j) => (
                          <label key={j.id} className="op-check">
                            <input
                              type="checkbox"
                              checked={activityJobRoleIds.includes(j.id)}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setActivityJobRoleIds((ids) =>
                                  checked
                                    ? [...new Set([...ids, j.id])]
                                    : ids.filter((id) => id !== j.id),
                                );
                              }}
                              disabled={activitySaving}
                            />
                            {j.name}
                          </label>
                        ))}
                      </fieldset>
                    )}
                    {activityError && (
                      <p className="form-error">{activityError}</p>
                    )}
                    <Button type="submit" disabled={activitySaving}>
                      {activitySaving ? "Salvando…" : "Adicionar atividade"}
                    </Button>
                  </form>
                )}
              </>
            )}
          </Column>
        </div>
      )}
    </div>
  );
}
