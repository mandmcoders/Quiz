/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useCallback, useMemo } from 'react';
import Papa from 'papaparse';
import { 
  Upload, 
  CheckCircle2, 
  XCircle, 
  ArrowRight, 
  RefreshCcw, 
  FileWarning,
  Trophy,
  BrainCircuit
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { GoogleGenAI } from "@google/genai";
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

// Utility for tailwind classes
function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// Types
interface FunctionData {
  id: string;
  funcao: string;
  output: string;
  numeroP: number;
  parametros: { name: string; type: string }[];
}

enum QuizStage {
  UPLOAD = 'UPLOAD',
  QUESTION_OUTPUT = 'QUESTION_OUTPUT',
  QUESTION_COUNT = 'QUESTION_COUNT',
  QUESTION_TYPES = 'QUESTION_TYPES',
  FINISHED = 'FINISHED'
}

const REQUIRED_COLUMNS = ['Função', 'Output'];

export default function App() {
  const [data, setData] = useState<FunctionData[]>([]);
  const [completedIds, setCompletedIds] = useState<Set<string>>(new Set());
  const [currentStage, setCurrentStage] = useState<QuizStage>(QuizStage.UPLOAD);
  const [currentIndex, setCurrentIndex] = useState<number>(-1);
  const [options, setOptions] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ isCorrect: boolean; message: string } | null>(null);
  
  // For Stage 3: Types
  const [typeAnswers, setTypeAnswers] = useState<string[]>([]);

  const ai = useMemo(() => new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }), []);

  const resetQuiz = () => {
    setData([]);
    setCompletedIds(new Set());
    setCurrentStage(QuizStage.UPLOAD);
    setCurrentIndex(-1);
    setError(null);
    setFeedback(null);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      complete: (results) => {
        const headers = results.meta.fields || [];
        const isValid = REQUIRED_COLUMNS.every(col => headers.includes(col));

        if (!isValid) {
          setError(`Ficheiro inválido. O CSV deve conter as colunas: ${REQUIRED_COLUMNS.join(', ')}`);
          return;
        }

        const parsedData: FunctionData[] = results.data.map((row: any, idx: number) => {
          const params = [];
          // Check parametro1, parametro 2, parametro 3...
          // The sample has "parametro1", "parametro 2", "parametro 3" (note the space inconsistency)
          for (let i = 1; i <= 5; i++) {
            const pKey = i === 1 ? 'parametro1' : `parametro ${i}`;
            const tKey = `Tipo${i}`;
            if (row[pKey] && row[pKey].trim()) {
              params.push({
                name: row[pKey].trim(),
                type: row[tKey]?.trim() || 'Desconhecido'
              });
            }
          }

          return {
            id: `func-${idx}`,
            funcao: row['Função']?.trim() || '',
            output: row['Output']?.trim() || '',
            numeroP: params.length,
            parametros: params
          };
        }).filter(f => f.funcao && f.output);

        if (parsedData.length === 0) {
          setError("O ficheiro não contém dados válidos.");
          return;
        }

        setData(parsedData);
        setError(null);
        startNextQuestion(parsedData, new Set());
      },
      error: () => {
        setError("Erro ao ler o ficheiro CSV.");
      }
    });
  };

  const generateDistractors = async (correctOutput: string, allOutputs: string[]) => {
    setLoading(true);
    try {
      // Try to get some from other rows first
      const otherOutputs = allOutputs.filter(o => o !== correctOutput);
      let distractors: string[] = [];
      
      if (otherOutputs.length >= 2) {
        // Pick 2 random from other rows
        const shuffled = [...otherOutputs].sort(() => 0.5 - Math.random());
        distractors = shuffled.slice(0, 2);
      } else {
        // Use AI to generate plausible but wrong outputs
        const response = await ai.models.generateContent({
          model: "gemini-3-flash-preview",
          contents: `Gera 2 alternativas incorretas mas plausíveis para a seguinte descrição de output de uma função de programação: "${correctOutput}". Responde apenas com as duas alternativas separadas por uma linha nova.`,
        });
        distractors = response.text?.split('\n').map(s => s.trim()).filter(s => s) || [];
      }

      const finalOptions = [correctOutput, ...distractors].sort(() => 0.5 - Math.random());
      setOptions(finalOptions);
    } catch (err) {
      console.error(err);
      // Fallback
      setOptions([correctOutput, "Opção incorreta 1", "Opção incorreta 2"].sort(() => 0.5 - Math.random()));
    } finally {
      setLoading(false);
    }
  };

  const startNextQuestion = async (currentData: FunctionData[], currentCompleted: Set<string>) => {
    const remaining = currentData.filter(f => !currentCompleted.has(f.id));
    
    if (remaining.length === 0) {
      setCurrentStage(QuizStage.FINISHED);
      return;
    }

    const randomIndex = Math.floor(Math.random() * remaining.length);
    const selectedFunction = remaining[randomIndex];
    const originalIndex = currentData.findIndex(f => f.id === selectedFunction.id);

    setCurrentIndex(originalIndex);
    setCurrentStage(QuizStage.QUESTION_OUTPUT);
    setFeedback(null);
    setTypeAnswers([]);
    
    await generateDistractors(selectedFunction.output, currentData.map(d => d.output));
  };

  const handleOutputAnswer = (answer: string) => {
    const current = data[currentIndex];
    if (answer === current.output) {
      setFeedback({ isCorrect: true, message: "Correto! Vamos para a próxima etapa." });
      setTimeout(() => {
        setFeedback(null);
        setCurrentStage(QuizStage.QUESTION_COUNT);
      }, 1500);
    } else {
      setFeedback({ isCorrect: false, message: "Errado! Tenta outra função." });
      setTimeout(() => {
        startNextQuestion(data, completedIds);
      }, 2000);
    }
  };

  const handleCountAnswer = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    const answer = parseInt(formData.get('count') as string);
    const current = data[currentIndex];

    if (answer === current.numeroP) {
      setFeedback({ isCorrect: true, message: "Correto! Agora os tipos de dados." });
      setTimeout(() => {
        setFeedback(null);
        if (current.numeroP > 0) {
          setCurrentStage(QuizStage.QUESTION_TYPES);
          setTypeAnswers(new Array(current.numeroP).fill(''));
        } else {
          // No params, complete immediately
          const nextCompleted = new Set(completedIds).add(current.id);
          setCompletedIds(nextCompleted);
          startNextQuestion(data, nextCompleted);
        }
      }, 1500);
    } else {
      setFeedback({ isCorrect: false, message: `Errado! O correto seria ${current.numeroP}.` });
      setTimeout(() => {
        startNextQuestion(data, completedIds);
      }, 2000);
    }
  };

  const handleTypeAnswer = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const current = data[currentIndex];
    const isAllCorrect = typeAnswers.every((ans, idx) => 
      ans.trim().toLowerCase() === current.parametros[idx].type.toLowerCase()
    );

    if (isAllCorrect) {
      setFeedback({ isCorrect: true, message: "Excelente! Função dominada." });
      const nextCompleted = new Set(completedIds).add(current.id);
      setCompletedIds(nextCompleted);
      setTimeout(() => {
        startNextQuestion(data, nextCompleted);
      }, 1500);
    } else {
      setFeedback({ isCorrect: false, message: "Alguns tipos estão incorretos. Tenta outra função." });
      setTimeout(() => {
        startNextQuestion(data, completedIds);
      }, 2000);
    }
  };

  return (
    <div className="min-h-screen bg-[#f5f5f0] text-[#1a1a1a] font-serif p-4 md:p-8 flex flex-col items-center">
      <header className="max-w-4xl w-full mb-12 text-center">
        <motion.h1 
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className="text-4xl md:text-6xl font-black tracking-tight mb-4 text-[#5A5A40]"
        >
          QUIZ DE FUNÇÕES
        </motion.h1>
        <p className="text-lg opacity-70 italic">Domina a lógica, os parâmetros e os tipos.</p>
      </header>

      <main className="max-w-2xl w-full bg-white rounded-[32px] shadow-xl p-8 md:p-12 relative overflow-hidden border border-black/5">
        <AnimatePresence mode="wait">
          {currentStage === QuizStage.UPLOAD && (
            <motion.div
              key="upload"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 1.05 }}
              className="flex flex-col items-center text-center"
            >
              <div className="w-20 h-20 bg-[#f5f5f0] rounded-full flex items-center justify-center mb-6">
                <Upload className="w-10 h-10 text-[#5A5A40]" />
              </div>
              <h2 className="text-2xl font-bold mb-4">Carrega o teu Ficheiro CSV</h2>
              <p className="mb-8 opacity-70">
                O ficheiro deve conter as colunas: <br/>
                <code className="bg-[#f5f5f0] px-2 py-1 rounded text-sm font-mono">Função, Output, NumeroP, parametro1, Tipo1...</code>
              </p>
              
              <label className="cursor-pointer bg-[#5A5A40] text-white px-8 py-4 rounded-full hover:bg-[#4a4a35] transition-colors flex items-center gap-2 font-sans font-medium">
                <input type="file" accept=".csv" onChange={handleFileUpload} className="hidden" />
                Selecionar Ficheiro
              </label>

              {error && (
                <motion.div 
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  className="mt-6 p-4 bg-red-50 text-red-600 rounded-2xl flex items-center gap-3 border border-red-100"
                >
                  <FileWarning className="shrink-0" />
                  <p className="text-sm text-left">{error}</p>
                </motion.div>
              )}
            </motion.div>
          )}

          {currentStage !== QuizStage.UPLOAD && currentStage !== QuizStage.FINISHED && currentIndex !== -1 && (
            <motion.div
              key="quiz"
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              className="w-full"
            >
              <div className="flex justify-between items-center mb-8">
                <span className="text-xs uppercase tracking-widest font-sans font-bold opacity-40">
                  Questão {completedIds.size + 1} de {data.length}
                </span>
                <div className="flex gap-1">
                  {data.map((_, i) => (
                    <div 
                      key={i} 
                      className={cn(
                        "w-2 h-2 rounded-full transition-colors",
                        completedIds.has(data[i].id) ? "bg-green-500" : i === currentIndex ? "bg-[#5A5A40]" : "bg-gray-200"
                      )}
                    />
                  ))}
                </div>
              </div>

              <h3 className="text-3xl md:text-4xl font-bold mb-8 text-center leading-tight">
                {data[currentIndex].funcao}
              </h3>

              {currentStage === QuizStage.QUESTION_OUTPUT && (
                <div className="space-y-4">
                  <p className="text-center opacity-60 mb-6 italic">Qual é o output desta função?</p>
                  {loading ? (
                    <div className="flex justify-center py-12">
                      <RefreshCcw className="animate-spin text-[#5A5A40]" />
                    </div>
                  ) : (
                    options.map((opt, idx) => (
                      <button
                        key={idx}
                        onClick={() => handleOutputAnswer(opt)}
                        disabled={!!feedback}
                        className={cn(
                          "w-full text-left p-6 rounded-2xl border-2 transition-all duration-200 group flex items-start gap-4",
                          feedback?.isCorrect && opt === data[currentIndex].output ? "bg-green-50 border-green-500 text-green-700" :
                          feedback && !feedback.isCorrect && opt === data[currentIndex].output ? "bg-green-50 border-green-500" :
                          "border-[#f5f5f0] hover:border-[#5A5A40] hover:bg-[#f5f5f0]"
                        )}
                      >
                        <span className="font-sans font-bold text-[#5A5A40] opacity-30 group-hover:opacity-100">
                          {String.fromCharCode(65 + idx)}
                        </span>
                        <span className="font-sans">{opt}</span>
                      </button>
                    ))
                  )}
                </div>
              )}

              {currentStage === QuizStage.QUESTION_COUNT && (
                <form onSubmit={handleCountAnswer} className="space-y-8">
                  <p className="text-center opacity-60 italic">Quantos parâmetros tem esta função?</p>
                  <div className="flex justify-center">
                    <input
                      autoFocus
                      type="number"
                      name="count"
                      required
                      className="text-6xl font-bold text-center w-32 bg-transparent border-b-4 border-[#5A5A40] focus:outline-none focus:border-[#4a4a35] pb-2"
                    />
                  </div>
                  <button 
                    type="submit"
                    disabled={!!feedback}
                    className="w-full bg-[#5A5A40] text-white py-4 rounded-full font-sans font-bold hover:bg-[#4a4a35] transition-colors"
                  >
                    Confirmar
                  </button>
                </form>
              )}

              {currentStage === QuizStage.QUESTION_TYPES && (
                <form onSubmit={handleTypeAnswer} className="space-y-6">
                  <p className="text-center opacity-60 italic mb-4">Indica o tipo de dados de cada parâmetro:</p>
                  <div className="space-y-4">
                    {data[currentIndex].parametros.map((param, idx) => (
                      <div key={idx} className="flex flex-col gap-2">
                        <label className="text-sm font-sans font-bold opacity-50 uppercase tracking-wider">
                          Parâmetro {idx + 1}: {param.name}
                        </label>
                        <input
                          required
                          placeholder="ex: Inteiro, String, Booleano..."
                          value={typeAnswers[idx]}
                          onChange={(e) => {
                            const newAnswers = [...typeAnswers];
                            newAnswers[idx] = e.target.value;
                            setTypeAnswers(newAnswers);
                          }}
                          className="w-full p-4 bg-[#f5f5f0] rounded-xl font-sans focus:outline-none focus:ring-2 focus:ring-[#5A5A40]/20"
                        />
                      </div>
                    ))}
                  </div>
                  <button 
                    type="submit"
                    disabled={!!feedback}
                    className="w-full bg-[#5A5A40] text-white py-4 rounded-full font-sans font-bold hover:bg-[#4a4a35] transition-colors mt-4"
                  >
                    Verificar Tipos
                  </button>
                </form>
              )}

              <AnimatePresence>
                {feedback && (
                  <motion.div
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    className={cn(
                      "mt-8 p-4 rounded-2xl flex items-center justify-center gap-3 text-lg font-bold",
                      feedback.isCorrect ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"
                    )}
                  >
                    {feedback.isCorrect ? <CheckCircle2 /> : <XCircle />}
                    {feedback.message}
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          )}

          {currentStage === QuizStage.FINISHED && (
            <motion.div
              key="finished"
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              className="text-center py-8"
            >
              <div className="w-24 h-24 bg-yellow-100 rounded-full flex items-center justify-center mx-auto mb-8">
                <Trophy className="w-12 h-12 text-yellow-600" />
              </div>
              <h2 className="text-4xl font-bold mb-4">Parabéns!</h2>
              <p className="text-xl opacity-70 mb-12">Completaste todas as funções com sucesso.</p>
              
              <button
                onClick={resetQuiz}
                className="bg-[#5A5A40] text-white px-12 py-4 rounded-full font-sans font-bold hover:bg-[#4a4a35] transition-all flex items-center gap-2 mx-auto"
              >
                <RefreshCcw className="w-5 h-5" />
                Recomeçar Quiz
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      <footer className="mt-12 text-center opacity-30 text-sm font-sans flex items-center gap-2">
        <BrainCircuit className="w-4 h-4" />
        <span>Powered by Gemini AI & React</span>
      </footer>
    </div>
  );
}
