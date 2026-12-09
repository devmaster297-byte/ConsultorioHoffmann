// src/app/page.tsx
import { redirect } from 'next/navigation'

export default function RootPage() {
  // A Agenda é a tela inicial (decisão do Marco, 2026-12-08): abrir o app
  // já mostra o dia de trabalho e evita a tela branca do redirecionamento.
  redirect('/agenda')
}