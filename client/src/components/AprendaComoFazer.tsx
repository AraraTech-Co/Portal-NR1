import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { fetchTrainings } from "@/api/modules";
import { cursosDaTela, type TelaComTrilha } from "@/lib/trilha";
import "./aprenda-como-fazer.css";

type Curso = Awaited<ReturnType<typeof fetchTrainings>>[number];

/**
 * "Aprenda como fazer": o atalho da tela de ferramenta para os cursos da
 * trilha que a empresa já adicionou. Sem curso adicionado, ou sem acesso à
 * lista de treinamentos, a linha não aparece. [F4-2]
 */
export function AprendaComoFazer({ tela }: { tela: TelaComTrilha }) {
  const [cursos, setCursos] = useState<Curso[] | null>(null);

  useEffect(() => {
    let vivo = true;
    fetchTrainings()
      .then((lista) => vivo && setCursos(lista))
      .catch(() => vivo && setCursos([]));
    return () => {
      vivo = false;
    };
  }, []);

  const daTela = cursos ? cursosDaTela(tela, cursos) : [];
  if (daTela.length === 0) return null;
  return (
    <p className="aprenda-como-fazer">
      <span>Aprenda como fazer:</span>
      {daTela.map((c) => (
        <Link key={c.id} to={`/treinamentos/${c.id}`}>
          {c.title}
        </Link>
      ))}
    </p>
  );
}
