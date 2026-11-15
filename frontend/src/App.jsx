import { useState } from 'react'
import './App.css'
import ElectricLogo from "@/components/ElectricLogo"
import { LoginForm }from "@/components/login-form"


function App() {

  return (
    <>
     <div className="min-h-screen flex flex-col">
       <div className="flex-1 flex items-center justify-center">
         <LoginForm className="w-full max-w-sm" />
       </div>
     <div style={{ width: '100%', height: '300px', position: 'relative'}}>
      <ElectricLogo
          src="/AxiomLogo.svg"
          color="#65ac36"
          glowColor="#2ba35d"
          scale={.8}
          strands={4}
          bend={0.1}
          crackle={1}
          arcs={.5}
          speed={1.5}
          interactive
          intensity={.75}
          glow={1}
          thickness={2}
          flicker={0.1}
          fill={2}
          cursorIntensity={0}
          cursorRadius={100}
        />
    </div>
    </div>
    </>
  )
}

export default App
